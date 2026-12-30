/** Right-sidebar Bible dictionary panel: articles, outline, clickable verse refs and See links, history. */
import { ItemView, Platform, WorkspaceLeaf } from "obsidian";
import type CatenaPlugin from "../main";
import { ordered } from "../core/order";
import { DICTIONARIES, DICTIONARY_NAMES, lookup, lookupKey, variants } from "../core/dictionary";
import type { DictArticle, DictBlock, DictIndex, DictionaryId, LookupResult } from "../core/dictionary";

export const VIEW_TYPE_DICTIONARY_PANEL = "catena-dictionary-panel";

export type DictTarget = { dict: DictionaryId; id: string; block?: number; start?: number; end?: number };

/** Verse-link hook; `main.ts` sets it to open the verse panel. */
export const dictActions: { verse?: (plugin: CatenaPlugin, key: string) => void } = {};

const FOOTERS: Record<DictionaryId, string> = {
  abd: "The Anchor Bible Dictionary, ed. David Noel Freedman (Doubleday, 1992)",
  tyndale: "Adapted from Tyndale Open Bible Dictionary. The original work by Tyndale House Publishers is available for free at http://www.tyndaleopenresources.com. CC BY-SA 4.0. Layout and links converted for Catena; maps, pictures and text styles left out.",
};
const STUB_TEXT = "Article text not found in this copy";
const SEE_PREFIX = /\bsee (also )?/gi;
const UPPER_RUN = /[A-Z][A-Z’'\-]*(?:[ ,]+[A-Z][A-Z’'\-]*)*(?![a-z])/y;
const MIXED_RUN = /[A-Z][^.;)\n]*/y;
const CATEGORY = /\s*\(([A-Z][A-Z ]*)\)/y;
const CAT_ANY = /\s*\([A-Z][A-Z ]*\)/g;

type SeeSpan = { start: number; end: number; term: string };

/** Find "See X" / "(see X; Y)" cross-references; a span is only returned when `has(term)` says it resolves. */
export function seeSpans(text: string, has: (term: string) => boolean): SeeSpan[] {
  const out: SeeSpan[] = [];
  for (const m of text.matchAll(SEE_PREFIX)) {
    let pos = m.index! + m[0].length;
    let first = true;
    for (;;) {
      UPPER_RUN.lastIndex = pos;
      MIXED_RUN.lastIndex = pos;
      const up = UPPER_RUN.exec(text);
      let core: string, end: number;
      if (up) {
        core = up[0];
        end = pos + core.length;
        CATEGORY.lastIndex = end;
        const c = CATEGORY.exec(text);
        if (c) end += c[0].length;
        // a comma run ("ZION, MOUNT") falls back to its first element when the whole does not resolve
        if (!has(core) && core.includes(",")) core = core.split(",")[0].trim();
      } else {
        const mx = MIXED_RUN.exec(text);
        if (!mx) break;
        end = pos + mx[0].trimEnd().length;
        core = mx[0].trimEnd().replace(CAT_ANY, "").replace(/\s+\d+$/, "").trim();
      }
      if (core && has(core)) {
        out.push({ start: first ? m.index! : pos, end, term: core });
        first = false;
      }
      const sep = /\s*;\s*(?=[A-Z])/y;
      sep.lastIndex = end;
      const s = sep.exec(text);
      if (!s) break;
      pos = end + s[0].length;
    }
  }
  return out;
}

type View =
  | { kind: "article"; t: DictTarget }
  | { kind: "candidates"; dict: DictionaryId; term: string; ids: string[] }
  | { kind: "none"; term: string; suggestions: { dict: DictionaryId; id: string; title: string }[] }
  | { kind: "empty" };

type Seg = { text: string; link?: { kind: "ref"; key: string } | { kind: "see"; term: string } | { kind: "article"; id: string }; flash?: boolean };

/** Split a block's text into plain / ref / See segments, then mark the flash range. */
function segments(b: DictBlock, flash?: [number, number], has: (term: string) => boolean = () => false): Seg[] {
  const spans: { start: number; end: number; link: NonNullable<Seg["link"]> }[] = [];
  for (const r of [...(b.refs ?? [])].sort((x, y) => x.start - y.start)) {
    if (r.start < (spans[spans.length - 1]?.end ?? 0) || r.end > b.text.length) continue;
    const t = r.target;
    spans.push({ start: r.start, end: r.end, link: { kind: "ref", key: `${t.book} ${t.chapter}:${t.verse}` } });
  }
  for (const l of b.links ?? []) spans.push({ start: l.start, end: l.end, link: { kind: "article", id: l.id } });
  if (b.type === "p" && !b.links) {
    const refs = [...spans];
    for (const { start, end, term } of seeSpans(b.text, has)) {
      if (refs.some((s) => start < s.end && end > s.start)) continue;
      if (spans.some((s) => start < s.end && end > s.start)) continue;
      spans.push({ start, end, link: { kind: "see", term } });
    }
    spans.sort((x, y) => x.start - y.start);
  }
  const cuts = new Set<number>([0, b.text.length]);
  for (const s of spans) { cuts.add(s.start); cuts.add(s.end); }
  if (flash) { cuts.add(Math.max(0, Math.min(flash[0], b.text.length))); cuts.add(Math.max(0, Math.min(flash[1], b.text.length))); }
  const pts = [...cuts].sort((x, y) => x - y);
  const out: Seg[] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const [s, e] = [pts[i], pts[i + 1]];
    const span = spans.find((x) => s >= x.start && e <= x.end);
    out.push({ text: b.text.slice(s, e), link: span?.link, flash: !!flash && s >= flash[0] && e <= flash[1] });
  }
  return out;
}

export class DictionaryPanel extends ItemView {
  private view: View = { kind: "empty" };
  private history: View[] = [];
  private token = 0;
  private query = "";

  constructor(leaf: WorkspaceLeaf, private plugin: CatenaPlugin) {
    super(leaf);
  }

  getViewType(): string { return VIEW_TYPE_DICTIONARY_PANEL; }
  getDisplayText(): string { return "Bible dictionary"; }
  getIcon(): string { return "book-open"; }

  async onOpen(): Promise<void> {
    this.contentEl.addClass("catena-dict");
    if (this.view.kind === "empty") await this.render();
  }

  async onClose(): Promise<void> {
    this.token++;
  }

  /** Show an article; the previous view goes on the history stack. */
  async showArticle(t: DictTarget): Promise<void> {
    await this.go({ kind: "article", t });
  }

  /** Look a term up in `prefer`, or in the first dictionary that has it: one hit opens the article, otherwise a list. */
  async showLookup(term: string, prefer?: DictionaryId): Promise<void> {
    this.query = term;
    const all = await this.indexes();
    if (!all.length) return this.go({ kind: "empty" });
    const suggestions: { dict: DictionaryId; id: string; title: string }[] = [];
    for (const [dict, index] of prefer ? all.filter(([d]) => d === prefer) : all) {
      const r = lookup(index, term);
      if (r.kind !== "none") return this.showResult(dict, index, r, term);
      suggestions.push(...r.suggestions.map((id) => ({ dict, id, title: index.articles[id]?.title ?? id })));
    }
    // a title two dictionaries share is suggested once: its article links to the other
    const titles = new Set<string>();
    return this.go({ kind: "none", term, suggestions: suggestions.filter(({ dict, title }) => {
      const k = lookupKey(title);
      if (dict !== all[0][0] && titles.has(k)) return false;
      titles.add(k);
      return true;
    }) });
  }

  private async showResult(dict: DictionaryId, index: DictIndex, r: Exclude<LookupResult, { kind: "none" }>, term: string): Promise<void> {
    if (r.kind === "article") return this.showArticle({ dict, id: r.id, block: await this.partBlock(dict, index, r.id, term) });
    return this.go({ kind: "candidates", dict, term, ids: r.ids });
  }

  /** The dictionaries in this vault. */
  private async indexes(): Promise<[DictionaryId, DictIndex][]> {
    const got = await Promise.all(ordered(DICTIONARIES, this.plugin.settings?.dictionaryOrder).map(async (id) => [id, await this.plugin.store.dictIndex(id)] as const));
    return got.filter((x): x is [DictionaryId, DictIndex] => !!x[1]);
  }

  /** When the query is a part's own key ("First Isaiah"), the index of that part's heading block. */
  private async partBlock(dict: DictionaryId, index: DictIndex, id: string, term: string): Promise<number | undefined> {
    const parts = index.parts?.[id];
    const info = index.articles[id];
    if (!parts?.length || !info) return undefined;
    const qs = variants(lookupKey(term));
    const part = parts.find((p) => [lookupKey(p), lookupKey(`${info.title} ${p}`)].some((k) => qs.includes(k)));
    if (!part) return undefined;
    const art = (await this.plugin.store.dictShard(dict, info.shard))?.[id];
    const i = art?.blocks.findIndex((b) => b.type === "h" && b.level === 1 && b.text === part) ?? -1;
    return i >= 0 ? i : undefined;
  }

  /** Draw the panel again, after dictionaries were added, removed or reordered. */
  async refresh(): Promise<void> {
    const v = this.view;
    const dict = v.kind === "article" ? v.t.dict : v.kind === "candidates" ? v.dict : null;
    if (dict && !(await this.plugin.store.dictIndex(dict))) this.view = { kind: "empty" };
    await this.render();
  }

  async back(): Promise<void> {
    const prev = this.history.pop();
    if (!prev) return;
    this.view = prev;
    await this.render();
  }

  private async go(v: View): Promise<void> {
    if (this.view.kind !== "empty") this.history.push(this.view);
    this.view = v;
    await this.render();
  }

  private async render(): Promise<void> {
    const token = ++this.token;
    const out = document.createElement("div");
    let after: (() => void) | undefined;
    try {
      after = await this.build(out);
    } catch (e) {
      console.error("Catena dictionary panel:", e);
      out.replaceChildren();
      this.addTop(out);
      out.createDiv({ cls: "catena-vp-none", text: "Could not load this entry." });
    }
    if (token !== this.token) return;
    this.contentEl.empty();
    this.contentEl.append(...Array.from(out.childNodes));
    after?.();
  }

  private addTop(out: HTMLElement): void {
    const input = out.createEl("input", { cls: "catena-dict-search", attr: { type: "text", placeholder: "Look up…" } });
    input.value = this.query;
    input.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      const v = input.value.trim();
      if (v) void this.showLookup(v).catch(console.error);
    });
    if (this.history.length) {
      const back = out.createEl("button", { cls: "catena-dict-back", text: "←", attr: { "aria-label": "Back" } });
      back.onclick = () => void this.back().catch(console.error);
    }
  }

  private async build(out: HTMLElement): Promise<(() => void) | undefined> {
    this.addTop(out);
    const all = await this.indexes();
    const v = this.view;
    if (!all.length) {
      out.createDiv({ cls: "catena-vp-none", text: "This vault has no Bible dictionary yet." });
      if (!Platform.isDesktopApp) return void out.createDiv({ cls: "catena-vp-hint", text: "Add one on a computer, in Settings → Catena." });
      const add = out.createEl("button", { cls: "mod-cta", text: `Add the ${DICTIONARY_NAMES.tyndale} (free)` });
      add.onclick = () => this.plugin.addDictionary("tyndale", () => void this.render());
      return;
    }
    if (v.kind === "empty") {
      out.createDiv({ cls: "catena-vp-hint", text: "Type a term and press Enter" });
    } else if (v.kind === "none") {
      out.createDiv({ cls: "catena-vp-none", text: `No article for '${v.term}'` });
      const list = out.createDiv({ cls: "catena-dict-suggestions" });
      for (const { dict, id, title } of v.suggestions) {
        const a = list.createEl("a", { cls: "catena-dict-suggestion", text: title, attr: { href: "#" } });
        a.onclick = (e) => { e.preventDefault(); void this.showArticle({ dict, id }).catch(console.error); };
        list.appendText(" ");
      }
    } else {
      const dict = v.kind === "candidates" ? v.dict : v.t.dict;
      const index = all.find(([d]) => d === dict)?.[1];
      if (!index) return void out.createDiv({ cls: "catena-vp-none", text: "Could not find this article" });
      const term = v.kind === "candidates" ? v.term : index.articles[v.t.id]?.title;
      if (all.length > 1) this.buildSwitch(out, all, dict, term);
      if (v.kind === "candidates") await this.buildCandidates(out, dict, index, v.ids);
      else return this.buildArticle(out, index, v.t);
    }
  }

  /** Which dictionary this is, with a link to each other one that has the same term. */
  private buildSwitch(out: HTMLElement, all: [DictionaryId, DictIndex][], dict: DictionaryId, term?: string): void {
    const row = out.createDiv({ cls: "catena-dict-source" });
    row.createSpan({ text: DICTIONARY_NAMES[dict] });
    for (const [other, index] of all) {
      if (other === dict || !term) continue;
      const r = lookup(index, term);
      if (r.kind === "none") continue;
      row.appendText(" · ");
      const a = row.createEl("a", { text: `Also in ${DICTIONARY_NAMES[other]}`, attr: { href: "#" } });
      a.onclick = (e) => { e.preventDefault(); void this.showResult(other, index, r, term).catch(console.error); };
    }
  }

  private async buildCandidates(out: HTMLElement, dict: DictionaryId, index: DictIndex, ids: string[]): Promise<void> {
    const shards = new Map<string, Promise<Record<string, DictArticle> | null>>();
    const load = (s: string) => { if (!shards.has(s)) shards.set(s, this.plugin.store.dictShard(dict, s)); return shards.get(s)!; };
    for (const id of ids) {
      const info = index.articles[id];
      if (!info) continue;
      const art = (await load(info.shard))?.[id];
      const row = out.createDiv({ cls: "catena-dict-candidate" });
      const head = row.createDiv({ cls: "catena-dict-cand-head" });
      head.createSpan({ cls: "catena-dict-cand-title", text: info.title });
      const meta = [info.category ? `(${info.category})` : "", info.number ?? ""].filter(Boolean).join(" ");
      if (meta) head.createSpan({ cls: "catena-dict-muted", text: ` ${meta}` });
      const snippet = art?.blocks[0]?.text.slice(0, 120);
      if (snippet) row.createDiv({ cls: "catena-dict-snippet", text: snippet });
      row.onclick = () => void this.showArticle({ dict, id }).catch(console.error);
    }
  }

  private async buildArticle(out: HTMLElement, index: DictIndex, t: DictTarget): Promise<(() => void) | undefined> {
    const info = index.articles[t.id];
    const art = info ? (await this.plugin.store.dictShard(t.dict, info.shard))?.[t.id] : undefined;
    if (!info || !art) {
      out.createDiv({ cls: "catena-vp-none", text: "Could not find this article" });
      return;
    }
    const head = out.createDiv({ cls: "catena-dict-header" });
    const title = head.createDiv({ cls: "catena-dict-title" });
    title.appendText(art.title);
    const meta = [art.category ? `(${art.category})` : "", info.number ?? ""].filter(Boolean).join(" ");
    if (meta) title.createSpan({ cls: "catena-dict-muted", text: ` ${meta}` });
    if (art.authors.length) head.createDiv({ cls: "catena-dict-authors", text: art.authors.join("; ") });

    const blockEls: HTMLElement[] = [];
    const seen = new Map<string, boolean>();
    const has = (term: string) => {
      let r = seen.get(term);
      if (r === undefined) seen.set(term, (r = lookup(index, term).kind !== "none"));
      return r;
    };
    if (art.outline.length) {
      const ol = out.createDiv({ cls: "catena-dict-outline" });
      for (const line of art.outline) {
        const a = ol.createEl("a", { text: line, attr: { href: "#" } });
        a.onclick = (e) => {
          e.preventDefault();
          const i = art.blocks.findIndex((b) => b.type === "h" && b.text === line);
          blockEls[i]?.scrollIntoView?.({ block: "start" });
        };
        ol.createEl("br");
      }
    }

    const body = out.createDiv({ cls: "catena-dict-body" });
    if (art.stub) {
      body.createDiv({ cls: "catena-vp-none", text: STUB_TEXT });
    } else {
      art.blocks.forEach((b, i) => {
        const flash: [number, number] | undefined = t.block === i && t.start !== undefined && t.end !== undefined ? [t.start, t.end] : undefined;
        if (b.type === "table") {
          // Tables come out of the print layout imperfectly, so they start folded under their caption.
          const d = body.createEl("details", { cls: "catena-dict-table" });
          blockEls[i] = d;
          this.fill(d.createEl("summary"), segments(b, flash, has), t.dict);
          const table = d.createEl("table");
          for (const row of Array.isArray(b.rows) ? b.rows : []) {
            if (!Array.isArray(row)) continue;
            const tr = table.createEl("tr");
            for (const cell of row) tr.createEl("td", { text: String(cell) });
          }
          return;
        }
        const tag = b.type === "h" ? ((b.level ?? 1) >= 2 ? "h5" : "h4") : "p";
        const el = body.createEl(tag);
        blockEls[i] = el;
        this.fill(el, segments(b, flash, has), t.dict);
      });
    }

    if (art.bibliography.length) {
      const d = out.createEl("details", { cls: "catena-dict-bib" });
      d.createEl("summary", { text: `Bibliography (${art.bibliography.length})` });
      for (const item of art.bibliography) d.createDiv({ text: item });
    }
    out.createDiv({ cls: "catena-wp-footer", text: FOOTERS[t.dict] });

    if (t.block === undefined) return;
    return () => { blockEls[t.block!]?.scrollIntoView?.({ block: "center" }); };
  }

  private fill(el: HTMLElement, segs: Seg[], dict: DictionaryId): void {
    for (const s of segs) {
      let host: HTMLElement = el;
      if (s.link) {
        const link = s.link;
        const a = el.createEl("a", { cls: link.kind === "ref" ? "catena-dict-ref" : "catena-dict-see", attr: { href: "#" } });
        a.onclick = (e) => {
          e.preventDefault();
          if (link.kind === "ref") dictActions.verse?.(this.plugin, link.key);
          else void (link.kind === "article" ? this.showArticle({ dict, id: link.id }) : this.showLookup(link.term, dict)).catch(console.error);
        };
        host = a;
      }
      if (s.flash) host.createEl("mark", { cls: "catena-dict-flash", text: s.text });
      else host.appendText(s.text);
    }
  }
}

/** Open (or reuse) the panel in the right sidebar, optionally showing an article or a lookup. */
export async function revealDictionaryPanel(plugin: CatenaPlugin, t?: DictTarget | { term: string }): Promise<void> {
  const { workspace } = plugin.app;
  let leaf: WorkspaceLeaf | null = workspace.getLeavesOfType(VIEW_TYPE_DICTIONARY_PANEL)[0] ?? null;
  if (!leaf) {
    leaf = workspace.getRightLeaf(false);
    if (!leaf) return;
    await leaf.setViewState({ type: VIEW_TYPE_DICTIONARY_PANEL, active: true });
  }
  await workspace.revealLeaf(leaf);
  const view = leaf.view;
  if (!t || !(view instanceof DictionaryPanel)) return;
  if ("term" in t) await view.showLookup(t.term);
  else await view.showArticle(t);
}

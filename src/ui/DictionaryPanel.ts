/** Right-sidebar Bible dictionary panel: articles, outline, clickable verse refs and See links, history. */
import { ItemView, WorkspaceLeaf } from "obsidian";
import type CatenaPlugin from "../main";
import { lookup, lookupKey, variants } from "../core/dictionary";
import type { DictArticle, DictBlock, DictIndex } from "../core/dictionary";

export const VIEW_TYPE_DICTIONARY_PANEL = "catena-dictionary-panel";

export type DictTarget = { id: string; block?: number; start?: number; end?: number };

/** Verse-link hook; `main.ts` sets it to open the verse panel. */
export const dictActions: { verse?: (plugin: CatenaPlugin, key: string) => void } = {};

const FOOTER = "The Anchor Bible Dictionary, ed. David Noel Freedman (Doubleday, 1992)";
const STUB_TEXT = "Article text not found in this copy";
const IMPORT_CMD = 'cd tools && .venv/bin/python -m catena_tools import-dictionary "../library/dictionaries/<file>.pdf" --id abd --title "Anchor Bible Dictionary"';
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
  | { kind: "candidates"; term: string; ids: string[] }
  | { kind: "none"; term: string; suggestions: string[] }
  | { kind: "empty" };

type Seg = { text: string; link?: { kind: "ref"; key: string } | { kind: "see"; term: string }; flash?: boolean };

/** Split a block's text into plain / ref / See segments, then mark the flash range. */
function segments(b: DictBlock, flash?: [number, number], has: (term: string) => boolean = () => false): Seg[] {
  const spans: { start: number; end: number; link: NonNullable<Seg["link"]> }[] = [];
  for (const r of [...(b.refs ?? [])].sort((x, y) => x.start - y.start)) {
    if (r.start < (spans[spans.length - 1]?.end ?? 0) || r.end > b.text.length) continue;
    const t = r.target;
    spans.push({ start: r.start, end: r.end, link: { kind: "ref", key: `${t.book} ${t.chapter}:${t.verse}` } });
  }
  if (b.type === "p") {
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

  /** Look a term up: one hit opens the article, otherwise a candidates / none list. */
  async showLookup(term: string): Promise<void> {
    this.query = term;
    const index = await this.plugin.store.dictIndex();
    if (!index) return this.go({ kind: "empty" });
    const r = lookup(index, term);
    if (r.kind === "article") return this.showArticle({ id: r.id, block: await this.partBlock(index, r.id, term) });
    if (r.kind === "candidates") return this.go({ kind: "candidates", term, ids: r.ids });
    return this.go({ kind: "none", term, suggestions: r.suggestions });
  }

  /** When the query is a part's own key ("First Isaiah"), the index of that part's heading block. */
  private async partBlock(index: DictIndex, id: string, term: string): Promise<number | undefined> {
    const parts = index.parts?.[id];
    const info = index.articles[id];
    if (!parts?.length || !info) return undefined;
    const qs = variants(lookupKey(term));
    const part = parts.find((p) => [lookupKey(p), lookupKey(`${info.title} ${p}`)].some((k) => qs.includes(k)));
    if (!part) return undefined;
    const art = (await this.plugin.store.dictShard(info.shard))?.[id];
    const i = art?.blocks.findIndex((b) => b.type === "h" && b.level === 1 && b.text === part) ?? -1;
    return i >= 0 ? i : undefined;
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
    const index = await this.plugin.store.dictIndex();
    const v = this.view;
    if (!index) {
      out.createDiv({ cls: "catena-vp-none", text: "No Bible dictionary imported" });
      out.createEl("code", { cls: "catena-dict-cmd", text: IMPORT_CMD });
      return;
    }
    if (v.kind === "empty") {
      out.createDiv({ cls: "catena-vp-hint", text: "Type a term and press Enter" });
    } else if (v.kind === "none") {
      out.createDiv({ cls: "catena-vp-none", text: `No article for '${v.term}'` });
      const list = out.createDiv({ cls: "catena-dict-suggestions" });
      for (const id of v.suggestions) {
        const a = list.createEl("a", { cls: "catena-dict-suggestion", text: index.articles[id]?.title ?? id, attr: { href: "#" } });
        a.onclick = (e) => { e.preventDefault(); void this.showArticle({ id }).catch(console.error); };
        list.appendText(" ");
      }
    } else if (v.kind === "candidates") {
      await this.buildCandidates(out, index, v.ids);
    } else {
      return this.buildArticle(out, index, v.t);
    }
  }

  private async buildCandidates(out: HTMLElement, index: DictIndex, ids: string[]): Promise<void> {
    const shards = new Map<string, Promise<Record<string, DictArticle> | null>>();
    const load = (s: string) => { if (!shards.has(s)) shards.set(s, this.plugin.store.dictShard(s)); return shards.get(s)!; };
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
      row.onclick = () => void this.showArticle({ id }).catch(console.error);
    }
  }

  private async buildArticle(out: HTMLElement, index: DictIndex, t: DictTarget): Promise<(() => void) | undefined> {
    const info = index.articles[t.id];
    const art = info ? (await this.plugin.store.dictShard(info.shard))?.[t.id] : undefined;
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
          this.fill(d.createEl("summary"), segments(b, flash, has));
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
        this.fill(el, segments(b, flash, has));
      });
    }

    if (art.bibliography.length) {
      const d = out.createEl("details", { cls: "catena-dict-bib" });
      d.createEl("summary", { text: `Bibliography (${art.bibliography.length})` });
      for (const item of art.bibliography) d.createDiv({ text: item });
    }
    out.createDiv({ cls: "catena-wp-footer", text: FOOTER });

    if (t.block === undefined) return;
    return () => { blockEls[t.block!]?.scrollIntoView?.({ block: "center" }); };
  }

  private fill(el: HTMLElement, segs: Seg[]): void {
    for (const s of segs) {
      let host: HTMLElement = el;
      if (s.link) {
        const link = s.link;
        const a = el.createEl("a", { cls: link.kind === "ref" ? "catena-dict-ref" : "catena-dict-see", attr: { href: "#" } });
        a.onclick = (e) => {
          e.preventDefault();
          if (link.kind === "ref") dictActions.verse?.(this.plugin, link.key);
          else void this.showLookup(link.term).catch(console.error);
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

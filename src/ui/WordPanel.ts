/** Right-sidebar Word panel: parsing, lexicon entries and other NT uses of a clicked Greek word. */
import { ItemView, WorkspaceLeaf } from "obsidian";
import type CatenaPlugin from "../main";
import { BOOKS } from "../core/canon";
import { LEXICON_NAMES, LEXICONS, type LexiconId, lookupLexicon, normalize, shard } from "../core/greek";
import type { BdagEntry, GreekWord, LemmaInfo } from "../core/greek";
import { expandMorph } from "../core/morph";
import type { VerseMap } from "../core/types";
import { parseVerseKey } from "../core/verses";
import { ordered } from "../core/order";
import { buildBdagDom, linkBdagRefs } from "./bdagDom";
import { openStudyPage } from "./bibleNav";
import { renderGreekLine } from "./greekLine";

export const VIEW_TYPE_WORD_PANEL = "catena-word-panel";

export type WordRef = { key: string; index: number };

const COMMON_WORD = 500;
const FOOTER = "Greek data: STEP Bible (stepbible.org), CC BY 4.0";
const ABBOTT_SMITH_CREDIT = "Abbott-Smith, edited by STEPBible.org at Tyndale House Cambridge, CC BY 4.0, adapted by Catena. ";
const STEP_DATA = "https://STEPBible.github.io/STEPBible-Data";

export class WordPanel extends ItemView {
  private word: WordRef | null = null;
  private history: WordRef[] = [];
  private token = 0;

  constructor(leaf: WorkspaceLeaf, private plugin: CatenaPlugin) {
    super(leaf);
  }

  getViewType(): string { return VIEW_TYPE_WORD_PANEL; }
  getDisplayText(): string { return "Word panel"; }
  getIcon(): string { return "languages"; }

  async onOpen(): Promise<void> {
    this.contentEl.addClass("catena-wp");
    if (!this.word) this.contentEl.createDiv({ cls: "catena-vp-hint", text: "Click a Greek word to see it here" });
  }

  async onClose(): Promise<void> {
    this.token++;
  }

  /** Show a word; the previous one goes on the history stack. */
  async setWord(w: WordRef): Promise<void> {
    if (this.word && (this.word.key !== w.key || this.word.index !== w.index)) this.history.push(this.word);
    this.word = w;
    await this.render();
  }

  /** Draw the word again, after lexicons were added, removed or reordered. */
  async refresh(): Promise<void> {
    await this.render();
  }

  /** Return to the previous word, if any. */
  async back(): Promise<void> {
    const prev = this.history.pop();
    if (!prev) return;
    this.word = prev;
    await this.render();
  }

  private async render(): Promise<void> {
    const token = ++this.token;
    const w = this.word;
    if (!w) return;
    const out = document.createElement("div");
    try {
      await this.build(out, w);
    } catch (e) {
      console.error("Catena word panel:", e);
      out.replaceChildren();
      this.addBack(out);
      out.createDiv({ cls: "catena-vp-none", text: "Could not load this word." });
    }
    if (token !== this.token) return;
    this.contentEl.empty();
    this.contentEl.append(...Array.from(out.childNodes));
  }

  private async build(out: HTMLElement, ref: WordRef): Promise<void> {
    const store = this.plugin.store;
    const v = parseVerseKey(ref.key);
    const chapter = v ? await store.greekChapter(v.book, v.chapter) : null;
    const word = v && chapter ? chapter[String(v.verse)]?.[ref.index] : undefined;
    this.addBack(out);
    if (!word) {
      out.createDiv({ cls: "catena-vp-none", text: "This vault has no Greek text yet. Add it in Settings → Catena, under Bibles." });
      return;
    }

    let info: LemmaInfo | null = null;
    const lemmaKey = normalize(word.lemma);
    let infoError = false;
    try {
      info = (await store.lemmaShard(shard(lemmaKey)))?.[lemmaKey] ?? null;
    } catch (e) {
      console.error("Catena word panel (lemma):", e);
      infoError = true;
    }
    this.renderHeader(out, word, info);

    const abbottSmith = await this.renderLexicons(out, word.lemma);

    const uses = out.createDiv({ cls: "catena-vp-section" });
    if (infoError) {
      uses.createDiv({ cls: "catena-vp-section-title", text: "Other uses" });
      uses.createDiv({ cls: "catena-vp-none", text: "Could not load other uses." });
    } else {
      try {
        await this.renderUses(uses, info);
      } catch (e) {
        console.error("Catena word panel (uses):", e);
        uses.empty();
        uses.createDiv({ cls: "catena-vp-section-title", text: "Other uses" });
        uses.createDiv({ cls: "catena-vp-none", text: "Could not load other uses." });
      }
    }
    const footer = out.createDiv({ cls: "catena-wp-footer" });
    footer.createDiv({ text: FOOTER });
    if (abbottSmith) footer.createDiv({ text: ABBOTT_SMITH_CREDIT }).createEl("a", { text: "Source", href: STEP_DATA, attr: { href: STEP_DATA } });
  }

  private addBack(out: HTMLElement): void {
    if (!this.history.length) return;
    const back = out.createEl("button", { cls: "catena-wp-back", text: "←", attr: { "aria-label": "Back" } });
    back.onclick = () => void this.back().catch(console.error);
  }

  private renderHeader(out: HTMLElement, w: GreekWord, info: LemmaInfo | null): void {
    const h = out.createDiv({ cls: "catena-wp-header" });
    h.createDiv({ cls: "catena-wp-surface", text: w.surface });
    const gloss = info?.gloss || w.gloss;
    h.createDiv({ cls: "catena-wp-lemma", text: gloss ? `${w.lemma} — ${gloss}` : w.lemma });
    const morph = h.createDiv({ cls: "catena-wp-morph", text: `${expandMorph(w.morph)} ` });
    morph.createSpan({ cls: "catena-wp-code", text: w.morph });
    const strongs = info?.strongs?.length ? info.strongs.join(", ") : w.strongs;
    if (strongs) h.createDiv({ cls: "catena-wp-strongs", text: strongs });
    if (w.gloss) h.createDiv({ cls: "catena-wp-context", text: `“${w.gloss}”` });
  }

  /** The first lexicon is open, others are folded below it. Returns whether Abbott-Smith is among them. */
  private async renderLexicons(out: HTMLElement, lemma: string): Promise<boolean> {
    const shown: LexiconId[] = [];
    for (const id of ordered(LEXICONS, this.plugin.settings?.lexiconOrder)) {
      const section = document.createElement("div");
      section.className = "catena-vp-section";
      const title = { cls: "catena-vp-section-title", text: LEXICON_NAMES[id] };
      const fold = shown.length ? section.createEl("details", { cls: "catena-wp-lexicon" }) : null;
      if (fold) fold.createEl("summary", title);
      else section.createDiv(title);
      if (!(await this.renderLexicon(id, (fold ?? section).createDiv({ cls: "catena-wp-bdag" }), lemma))) continue;
      out.appendChild(section);
      shown.push(id);
    }
    if (!shown.length) {
      const section = out.createDiv({ cls: "catena-vp-section" });
      section.createDiv({ cls: "catena-vp-section-title", text: "Lexicon" });
      section.createDiv({ cls: "catena-vp-none", text: "This vault has no lexicon yet. Add one in Settings → Catena, under Greek." });
    }
    return shown.includes("abbott-smith");
  }

  /** False when this lexicon is not in the vault. */
  private async renderLexicon(id: LexiconId, body: HTMLElement, lemma: string): Promise<boolean> {
    try {
      const res = await lookupLexicon(this.plugin.store, id, lemma);
      if (!res) return false;
      if (res.entries.length) {
        await this.showEntries(id, body, res.entries);
        return true;
      }
      body.createDiv({ cls: "catena-vp-none", text: `No exact ${LEXICON_NAMES[id]} entry` });
      const list = body.createDiv({ cls: "catena-wp-candidates" });
      const view = body.createDiv({ cls: "catena-wp-bdag-view" });
      for (const cand of res.candidates) {
        const a = list.createEl("a", { cls: "catena-wp-candidate", text: cand, attr: { href: "#" } });
        a.onclick = (e) => {
          e.preventDefault();
          void this.showCandidate(id, view, cand).catch(console.error);
        };
        list.appendText(" ");
      }
    } catch (e) {
      console.error(`Catena word panel (${id}):`, e);
      body.empty();
      body.createDiv({ cls: "catena-vp-none", text: `Could not load ${LEXICON_NAMES[id]}.` });
    }
    return true;
  }

  private async showCandidate(id: LexiconId, view: HTMLElement, cand: string): Promise<void> {
    view.empty();
    try {
      const entries = (await this.plugin.store.lexiconShard(id, shard(cand)))?.[cand] ?? [];
      if (entries.length) await this.showEntries(id, view, entries);
      else view.createDiv({ cls: "catena-vp-none", text: "No entry" });
    } catch (e) {
      console.error(`Catena word panel (${id} candidate):`, e);
      view.createDiv({ cls: "catena-vp-none", text: `Could not load ${LEXICON_NAMES[id]}.` });
    }
  }

  /** The default Bible's verses, or null: then BDAG's references stay plain text. */
  private async verses(): Promise<VerseMap["books"] | null> {
    try {
      const { store } = this.plugin;
      return (await store.versemap((await store.settings()).default_translation)).books;
    } catch {
      return null;
    }
  }

  private async showEntries(id: LexiconId, body: HTMLElement, entries: BdagEntry[]): Promise<void> {
    const books = id === "bdag" ? await this.verses() : null; // BDAG's file has no links of its own
    const open = (key: string) => {
      const p = parseVerseKey(key);
      if (p) void openStudyPage(this.plugin.app, p.book, p.chapter, p.verse).catch(console.error);
    };
    for (const e of entries) {
      const box = body.createDiv({ cls: "catena-wp-bdag-entry" });
      if (!e.html.includes("catena-bdag-hw")) box.createDiv({ cls: "catena-wp-headword", text: e.headword });
      buildBdagDom(e.html, box, open);
      if (books) linkBdagRefs(box, (b, c, v) => !!books[b]?.[c]?.[v], open);
    }
  }

  private async renderUses(section: HTMLElement, info: LemmaInfo | null): Promise<void> {
    section.createDiv({ cls: "catena-vp-section-title", text: `Other uses (${info?.count ?? 0})` });
    if (!info || !info.occ.length) return void section.createDiv({ cls: "catena-vp-none", text: "None" });
    const byBook = new Map<string, [string, number][]>();
    for (const o of info.occ) {
      const p = parseVerseKey(o[0]);
      if (!p) continue;
      const list = byBook.get(p.book) ?? [];
      list.push(o);
      byBook.set(p.book, list);
    }
    const books = [...byBook.keys()].sort((a, b) => BOOKS.indexOf(a) - BOOKS.indexOf(b));
    const common = info.count > COMMON_WORD;
    if (common) section.createDiv({ cls: "catena-vp-hint", text: "Common word — expand a book to list its verses." });
    const tr = (await this.plugin.store.translations())[0]?.id;
    books.forEach((book, i) => {
      const occ = byBook.get(book)!;
      const d = section.createEl("details", { cls: "catena-wp-book" });
      d.createEl("summary", { text: `${book} (${occ.length})` });
      const body = d.createDiv({ cls: "catena-wp-book-body" });
      let done = false;
      const fill = () => {
        if (done) return;
        done = true;
        void this.renderOccurrences(body, occ, tr).catch((e) => {
          console.error("Catena word panel (occurrences):", e);
          body.createDiv({ cls: "catena-vp-none", text: "Could not load these verses." });
        });
      };
      d.addEventListener("toggle", () => { if (d.open) fill(); });
      if (!common && i === 0) { d.open = true; fill(); }
    });
  }

  private async renderOccurrences(body: HTMLElement, occ: [string, number][], translation: string | undefined): Promise<void> {
    for (const [key, index] of occ) {
      const row = body.createDiv({ cls: "catena-wp-occ" });
      const p = parseVerseKey(key);
      if (!p) continue;
      const a = row.createEl("a", { cls: "catena-wp-key", text: key, attr: { href: "#" } });
      a.onclick = (e) => {
        e.preventDefault();
        void openStudyPage(this.plugin.app, p.book, p.chapter, p.verse).catch(console.error);
      };
      if (translation) {
        const text = (await this.plugin.store.verse(translation, p.book, p.chapter, p.verse))?.text;
        if (text) row.createDiv({ cls: "catena-wp-text", text });
      }
      await renderGreekLine(this.plugin, row, key, { emphasize: index, label: false });
    }
  }
}

/** Open (or reuse) the panel in the right sidebar, optionally showing a word. */
export async function revealWordPanel(plugin: CatenaPlugin, w?: WordRef): Promise<void> {
  const { workspace } = plugin.app;
  let leaf: WorkspaceLeaf | null = workspace.getLeavesOfType(VIEW_TYPE_WORD_PANEL)[0] ?? null;
  if (!leaf) {
    leaf = workspace.getRightLeaf(false);
    if (!leaf) return;
    await leaf.setViewState({ type: VIEW_TYPE_WORD_PANEL, active: true });
  }
  await workspace.revealLeaf(leaf);
  const view = leaf.view;
  if (w && view instanceof WordPanel) await view.setWord(w);
}

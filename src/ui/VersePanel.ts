/** Right-sidebar verse panel: follows the reader or study page and shows what the vault knows about the current verse. */
import { debounce, editorInfoField, ItemView, MarkdownView, TFile, WorkspaceLeaf } from "obsidian";
import { EditorView } from "@codemirror/view";
import type CatenaPlugin from "../main";
import { noteName } from "../core/canon";
import { rangeOf } from "../core/location";
import { effectiveRefs, isGuessed } from "../core/refsindex";
import type { Ref } from "../core/types";
import { refsInSpine, verseAtLine } from "../core/versePanel";
import { cachedSectionVerses, parseVerseKey, verseAtPoint, verseKey } from "../core/verses";
import { BookTexts } from "../core/bookText";
import { openStudyPage } from "./bibleNav";
import { renderCommentary } from "./commentary";
import { openEpub } from "./foliate";
import { renderGreekLine } from "./greekLine";
import { ReaderView } from "./ReaderView";
import { pageData, renderCites, renderHighlights, renderNotes, renderXrefs } from "./verseSections";
import { wantsNewTab } from "./newTab";

export const VIEW_TYPE_VERSE_PANEL = "catena-verse-panel";

const HINT_SELECT = "Select text to see its references";

type State =
  | { kind: "empty"; hint?: string }
  | { kind: "verse"; key: string }
  | { kind: "refs"; refs: Ref[] };

export class VersePanel extends ItemView {
  private state: State = { kind: "empty" };
  private token = 0;
  private stopFollow: (() => void) | null = null;
  private schedule = debounce(() => void this.render().catch(console.error), 150, true);
  private follow = debounce(() => void this.followActive().catch(console.error), 150, true);
  private followed: unknown = null;
  private followToken = 0;
  /** Commentaries opened for their text; released when the panel closes. */
  private texts = new BookTexts(async (bookId) => {
    const info = (await this.plugin.store.books()).find((b) => b.bookId === bookId);
    if (!info) throw new Error(`unknown book ${bookId}`);
    return openEpub(await this.plugin.io.readBinary(info.epubPath), `${bookId}.epub`);
  });
  /** Commentary sections expanded on the current verse. */
  private expanded = new Set<string>();

  constructor(leaf: WorkspaceLeaf, private plugin: CatenaPlugin) {
    super(leaf);
  }

  getViewType(): string { return VIEW_TYPE_VERSE_PANEL; }
  getDisplayText(): string { return "Verse panel"; }
  getIcon(): string { return "book-open-text"; }

  async onOpen(): Promise<void> {
    this.contentEl.addClass("catena-vp");
    const ws = this.app.workspace;
    this.registerEvent(ws.on("active-leaf-change", (leaf) => this.attach(leaf)));
    this.register(this.plugin.highlights.onChange(() => this.schedule()));
    this.register(this.plugin.linkIndex.onChange(() => this.schedule()));
    this.registerDomEvent(document, "pointerdown", (e) => {
      const pop = this.contentEl.querySelector(".catena-footnote");
      if (pop && !pop.contains(e.target as Node)) pop.remove();
    });
    this.attach(ws.getMostRecentLeaf());
    this.schedule();
  }

  async onClose(): Promise<void> {
    this.schedule.cancel();
    this.follow.cancel();
    this.followToken++;
    this.token++;
    this.stopFollow?.();
    this.stopFollow = null;
    this.texts.release();
  }

  /** Books were added, changed or removed. */
  reload(): void {
    this.texts.release();
    this.schedule();
  }

  /** Show a specific verse (verse menu, Reading-view click, editor cursor). */
  setVerse(key: string): void {
    if (this.state.kind === "verse" && this.state.key === key) return; // no-op: keep expansion and scroll
    this.state = { kind: "verse", key };
    this.expanded.clear();
    this.schedule();
  }

  // ---- following ---------------------------------------------------------------------------

  private attach(leaf: WorkspaceLeaf | null): void {
    if (!leaf || leaf === this.leaf) return;
    const view = leaf.view;
    if (!(view instanceof ReaderView) && !(view instanceof MarkdownView)) return;
    if (view === this.followed) return; // keyed on the view instance: a leaf can swap its view
    this.stopFollow?.();
    this.stopFollow = null;
    this.followed = view;
    if (view instanceof ReaderView) {
      const offs = [view.onRelocate(() => this.follow()), view.onSelectionChange(() => this.follow())];
      this.stopFollow = () => offs.forEach((f) => f());
    }
    this.follow();
  }

  private async followActive(): Promise<void> {
    const view = this.followed;
    const token = ++this.followToken;
    if (view instanceof ReaderView) {
      if (!view.view?.book) return;
      if (view.info?.kind === "bible") {
        const key = await readerVerse(this.plugin, view);
        if (key && token === this.followToken) this.setVerse(key);
        return;
      }
      const sel = view.selection();
      if (!sel) { this.state = { kind: "empty", hint: HINT_SELECT }; this.schedule(); return; }
      const refs = await selectionRefs(this.plugin, view, sel);
      if (token !== this.followToken) return;
      this.state = { kind: "refs", refs };
      this.schedule();
    } else if (view instanceof MarkdownView) {
      this.followStudyPage(view);
    }
    // later cursor moves in a study page come from the editor extension; Reading-view clicks call setVerse
  }

  /** Switched to a markdown view: follow it when it is a study page, else leave the panel as is. */
  private followStudyPage(view: MarkdownView): void {
    const file = view.file;
    const fm = file ? this.app.metadataCache.getFileCache(file)?.frontmatter : undefined;
    const chapter = Number(fm?.chapter);
    if (fm?.type !== "study-page" || typeof fm.book !== "string" || !Number.isInteger(chapter)) return;
    if (view.getMode() === "source") {
      const ed = view.editor;
      const first = ed.getCursor().line;
      const lines: string[] = [];
      for (let n = first; n < ed.lineCount() && n <= first + 40; n++) lines.push(ed.getLine(n));
      const verse = verseAtLine(lines, 0);
      if (verse !== null) return this.setVerse(verseKey(fm.book, chapter, verse));
    }
    // Reading view (or no verse at the cursor): keep the verse only if it is in this chapter
    const cur = this.state.kind === "verse" ? parseVerseKey(this.state.key) : null;
    if (cur && cur.book === fm.book && cur.chapter === chapter) return;
    this.state = { kind: "empty", hint: "Click a verse to see its notes and citations" };
    this.schedule();
  }

  // ---- rendering ---------------------------------------------------------------------------

  private async render(): Promise<void> {
    const token = ++this.token;
    const out = createDiv();
    try {
      if (this.state.kind === "empty") out.createDiv({ cls: "catena-vp-hint", text: this.state.hint ?? HINT_SELECT });
      else if (this.state.kind === "refs") await this.renderRefs(out, this.state.refs);
      else await this.renderVerse(out, this.state.key, () => token === this.token);
    } catch (e) {
      console.error("Catena verse panel:", e);
      out.empty();
      out.createDiv({ cls: "catena-vp-none", text: "Could not load this verse." });
    }
    if (token !== this.token) return;
    this.contentEl.empty();
    this.contentEl.append(...Array.from(out.childNodes));
  }

  private async renderVerse(out: HTMLElement, key: string, isCurrent: () => boolean): Promise<void> {
    const v = parseVerseKey(key);
    if (!v) return void out.createDiv({ cls: "catena-vp-hint", text: key });
    out.createDiv({ cls: "catena-vp-title", text: key });
    const data = await pageData(this.plugin, v.book, v.chapter);
    const section = (title: string, n: number) => {
      const s = out.createDiv({ cls: "catena-vp-section" });
      s.createDiv({ cls: "catena-vp-section-title", text: `${title} (${n})` });
      const body = s.createDiv({ cls: "catena-sp-panel" });
      if (!n) body.createDiv({ cls: "catena-vp-none", text: "None" });
      return body;
    };
    // the text itself arrives later; everything below does not wait for it
    const commentary = createDiv({ cls: "catena-vp-section" });
    const title = commentary.createDiv({ cls: "catena-vp-section-title" });
    const found = await renderCommentary(this.plugin, commentary.createDiv({ cls: "catena-sp-panel" }), key, {
      texts: this.texts, host: this.contentEl, isCurrent, onVerse: (k) => this.setVerse(k), expanded: this.expanded,
    }).catch((e) => { console.error("Catena commentary:", e); return 0; });
    title.textContent = `Commentary (${found})`;
    if (found) out.append(commentary);
    const highlights = this.plugin.highlights.forVerse(key);
    await renderHighlights(this.plugin, section("Your highlights", highlights.length), key);
    const notes = data.notes[key] ?? [];
    await renderNotes(this.plugin, section("Study notes", notes.length), data, key);
    const xrefs = data.xrefs[key] ?? [];
    renderXrefs(this.plugin, "", section("Cross-references", xrefs.length), data, key);
    const greek = createDiv();
    if (await renderGreekLine(this.plugin, greek, key, { label: false })) {
      const s = out.createDiv({ cls: "catena-vp-section" });
      s.createDiv({ cls: "catena-vp-section-title", text: "NA28" });
      s.createDiv({ cls: "catena-sp-panel" }).append(...Array.from(greek.childNodes));
    }
    const citeCount = (data.cites.get(key)?.length ?? 0) + (data.dict?.get(key)?.length ?? 0);
    renderCites(this.plugin, section("Cited in", citeCount), data, key);
    const backlinks = this.plugin.linkIndex.forVerse(noteName(v.book, v.chapter), v.verse);
    const mine = section("Your notes", backlinks.length);
    for (const path of backlinks) {
      const f = this.app.vault.getAbstractFileByPath(path);
      const name = f instanceof TFile ? f.basename : path;
      const a = mine.createEl("a", { text: name, cls: "internal-link", attr: { "data-href": path, href: path } });
      a.onclick = (e) => {
        e.preventDefault();
        void this.app.workspace.openLinkText(path, "", false);
      };
      mine.createEl("br");
    }
  }

  private async renderRefs(out: HTMLElement, refs: Ref[]): Promise<void> {
    out.createDiv({ cls: "catena-vp-title", text: `References in selection (${refs.length})` });
    if (!refs.length) return void out.createDiv({ cls: "catena-vp-none", text: "None" });
    for (const r of refs) {
      const row = out.createDiv({ cls: "catena-vp-ref" });
      if (isGuessed(r)) row.addClass("is-guessed");
      const t = r.target;
      const a = row.createEl("a", { text: r.label, cls: "catena-sp-cite-label", attr: { href: "#" } });
      a.onclick = (e) => {
        e.preventDefault();
        this.setVerse(verseKey(t.book, t.chapter, t.verse));
      };
      if (isGuessed(r)) row.createSpan({ text: " ?", cls: "catena-sp-guess", attr: { title: "Guessed reference (no explicit book name)" } });
      const go = row.createEl("a", { text: " · study page", cls: "catena-sp-xref", attr: { href: "#" } });
      go.onclick = (e) => {
        e.preventDefault(); // openStudyPage never creates notes from a click
        void openStudyPage(this.app, t.book, t.chapter, t.verse, "", wantsNewTab(e)).catch(console.error);
      };
    }
  }
}

/** Verse at the reader's selection start, else at the top of the viewport (Bible readers). */
async function readerVerse(plugin: CatenaPlugin, reader: ReaderView): Promise<string | null> {
  const sel = reader.selection();
  let doc: Document | undefined, index: number | undefined, point: Range | undefined;
  if (sel) ({ doc, index, range: point } = sel);
  else {
    const range = reader.view.lastLocation?.range;
    const loc = reader.currentLocation();
    if (range && loc) { doc = range.startContainer.ownerDocument ?? undefined; index = loc.spine; point = range; }
  }
  if (!doc || index === undefined || !point) return null;
  const d = doc, p = point;
  const verses = cachedSectionVerses(await plugin.store.versemap(reader.bookId), index);
  const hit = verseAtPoint(verses, (loc) => {
    const r = rangeOf(d, loc, loc);
    return r ? r.compareBoundaryPoints(Range.START_TO_START, p) : 1;
  });
  return hit?.key ?? null;
}

/** Effective refs of a book reader whose range intersects the selection. */
async function selectionRefs(plugin: CatenaPlugin, reader: ReaderView, sel: NonNullable<ReturnType<ReaderView["selection"]>>): Promise<Ref[]> {
  const [refs, ov] = await Promise.all([plugin.store.refs(reader.bookId), plugin.store.overrides(reader.bookId)]);
  const eff = effectiveRefs(refs.refs, ov.overrides);
  return refsInSpine(eff, sel.index, (r) => {
    const rr = rangeOf(sel.doc, r.start, r.end);
    // ref starts before the selection ends and ends after it starts
    return !!rr && rr.compareBoundaryPoints(Range.START_TO_END, sel.range) > 0 && rr.compareBoundaryPoints(Range.END_TO_START, sel.range) < 0;
  });
}

/** Editor extension: reports the cursor's verse (`^vN`) of study pages to the panel. */
export function studyCursorExtension(plugin: CatenaPlugin) {
  return EditorView.updateListener.of((u) => {
    if (!u.selectionSet && !u.docChanged) return;
    const panel = plugin.versePanel;
    const file = u.state.field(editorInfoField, false)?.file;
    if (!panel || !file) return;
    const fm = plugin.app.metadataCache.getFileCache(file)?.frontmatter;
    const chapter = Number(fm?.chapter);
    if (fm?.type !== "study-page" || typeof fm.book !== "string" || !Number.isInteger(chapter)) return;
    const doc = u.state.doc;
    const first = doc.lineAt(u.state.selection.main.head).number;
    const lines: string[] = [];
    for (let n = first; n <= doc.lines && n < first + 41; n++) lines.push(doc.line(n).text);
    const verse = verseAtLine(lines, 0);
    if (verse !== null) panel.setVerse(verseKey(fm.book, chapter, verse));
  });
}

/** Open (or reuse) the panel in the right sidebar, optionally at a verse. */
export async function revealVersePanel(plugin: CatenaPlugin, key?: string): Promise<void> {
  const { workspace } = plugin.app;
  let leaf: WorkspaceLeaf | null = workspace.getLeavesOfType(VIEW_TYPE_VERSE_PANEL)[0] ?? null;
  if (!leaf) {
    leaf = workspace.getRightLeaf(false);
    if (!leaf) return;
    await leaf.setViewState({ type: VIEW_TYPE_VERSE_PANEL, active: true });
  }
  await workspace.revealLeaf(leaf);
  if (key) plugin.versePanel?.setVerse(key);
}

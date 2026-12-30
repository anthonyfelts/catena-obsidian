/** Bible navigation: openVerse, "Go to verse" modal, and the verse menu in Bible readers. */
import { App, Menu, Modal, Notice } from "obsidian";
import type CatenaPlugin from "../main";
import { noteName, parseTyped } from "../core/canon";
import { rangeOf } from "../core/location";
import type { Location } from "../core/types";
import { parseVerseKey, sectionVerses, verseAtPoint, verseKey, type SectionVerse } from "../core/verses";
import { deleteHighlight } from "./deleteHighlight";
import { openReader, type ReaderView } from "./ReaderView";
import { highlightLabel, openHighlightNote } from "./readerHighlights";

export type VerseMenuContext = {
  plugin: CatenaPlugin;
  reader: ReaderView;
  key: string;
  book: string;
  chapter: number;
  verse: number;
  index: number;
  doc: Document;
  /** Highlights drawn under the click point (each gets an "Open highlight note" and a "Delete highlight" item). */
  highlights?: { path: string; label: string }[];
};

/**
 * Hooks later tasks fill in: Task 8 sets `highlight` / `highlightNote`, Task 10 sets `studyNotes` (reveals the verse panel).
 * A menu item is enabled only once its hook is set.
 */
export const verseMenuActions: {
  highlight?: (ctx: VerseMenuContext) => void | Promise<void>;
  highlightNote?: (ctx: VerseMenuContext) => void | Promise<void>;
  studyNotes?: (ctx: VerseMenuContext) => void | Promise<void>;
} = {};

/** Open the reader for a Bible translation at a verse ("Romans 8:28"). */
export async function openVerse(plugin: CatenaPlugin, key: string, translationId?: string, newTab = false): Promise<ReaderView | null> {
  const v = parseVerseKey(key);
  if (!v) {
    new Notice(`Catena: "${key}" is not a verse reference.`);
    return null;
  }
  const id = translationId ?? (await plugin.store.settings()).default_translation;
  return openReader(plugin, id, { verse: verseKey(v.book, v.chapter, v.verse) }, newTab);
}

/** Open a study page at a verse anchor; never creates a note (Notice when the page is missing). */
export async function openStudyPage(app: App, book: string, chapter: number, verse: number, sourcePath = "", newTab = false): Promise<boolean> {
  const name = noteName(book, chapter);
  if (!app.metadataCache.getFirstLinkpathDest(name, sourcePath)) {
    new Notice(`Catena: no study page "${name}" yet.`);
    return false;
  }
  await app.workspace.openLinkText(`${name}#^v${verse}`, sourcePath, newTab);
  return true;
}

/** Open a verse where the setting *Verse links open in* says. */
export async function openVerseLink(plugin: CatenaPlugin, key: string, newTab = false): Promise<void> {
  const v = parseVerseKey(key);
  if (!v) return;
  if (plugin.settings.verseLinkTarget === "reader") await openVerse(plugin, key, undefined, newTab);
  else await openStudyPage(plugin.app, v.book, v.chapter, v.verse, "", newTab);
}

export class GoToVerseModal extends Modal {
  private input!: HTMLInputElement;
  private select!: HTMLSelectElement;

  constructor(app: App, private plugin: CatenaPlugin, private translations: { id: string; label: string }[]) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText("Go to verse");
    const row = this.contentEl.createDiv({ cls: "catena-goto" });
    this.input = row.createEl("input", { type: "text", attr: { placeholder: "Rom 8:28" } });
    this.select = row.createEl("select", { cls: "dropdown" });
    // translations() lists the default translation first
    for (const t of this.translations) this.select.createEl("option", { text: t.label, value: t.id });
    const go = row.createEl("button", { text: "Go", cls: "mod-cta" });
    go.onclick = () => void this.submit();
    const tab = row.createEl("button", { text: "New tab", attr: { "aria-label": "Open in a new tab (Cmd/Ctrl+Enter)" } });
    tab.onclick = () => void this.submit(true);
    this.input.onkeydown = (e) => {
      if (e.key === "Enter") { e.preventDefault(); void this.submit(e.metaKey || e.ctrlKey); }
    };
    this.input.focus();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private async submit(newTab = false): Promise<void> {
    const t = parseTyped(this.input.value);
    if (!t) {
      new Notice(`Catena: cannot read "${this.input.value}" as a verse (try "Rom 8:28").`);
      return;
    }
    this.close();
    try {
      await openVerse(this.plugin, verseKey(t.book, t.chapter, t.verse), this.select.value || undefined, newTab);
    } catch (e) {
      console.error("Catena go to verse:", e);
    }
  }
}

export async function openGoToVerse(plugin: CatenaPlugin): Promise<void> {
  const translations = await plugin.store.translations().catch(() => []);
  if (!translations.length) {
    new Notice("Catena: no Bible translations found.");
    return;
  }
  new GoToVerseModal(plugin.app, plugin, translations).open();
}

// ---- verse menu -----------------------------------------------------------------------------

function caretRange(doc: Document, x: number, y: number): Range | null {
  const d = doc as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  };
  if (d.caretRangeFromPoint) return d.caretRangeFromPoint(x, y);
  const p = d.caretPositionFromPoint?.(x, y);
  if (!p) return null;
  const r = doc.createRange();
  r.setStart(p.offsetNode, p.offset);
  r.collapse(true);
  return r;
}

/** Attach the verse menu to every section of a Bible reader; returns a disposer. */
export function attachVerseMenu(plugin: CatenaPlugin, reader: ReaderView): () => void {
  const cache = new Map<number, Promise<SectionVerse[]>>();
  const versesFor = (index: number) => {
    let p = cache.get(index);
    if (!p) {
      p = plugin.store.versemap(reader.bookId).then((m) => sectionVerses(m, index));
      cache.set(index, p);
    }
    return p;
  };

  const onClick = async (e: MouseEvent, index: number, doc: Document) => {
    if (e.button !== 0 || e.defaultPrevented) return;
    const sel = doc.getSelection();
    if (sel && !sel.isCollapsed) return;
    if ((e.target as Element | null)?.closest?.("a")) return;
    const point = caretRange(doc, e.clientX, e.clientY);
    if (!point) return;
    const verses = await versesFor(index).catch(() => []);
    const hit = verseAtPoint(verses, (loc: Location) => {
      const r = rangeOf(doc, loc, loc);
      return r ? r.compareBoundaryPoints(Range.START_TO_START, point) : 1;
    });
    const parsed = hit && parseVerseKey(hit.key);
    if (!hit || !parsed) return;
    const frame = doc.defaultView?.frameElement as HTMLElement | null;
    const fr = frame?.getBoundingClientRect();
    const highlights = (reader.highlights?.highlightsAt(doc, e.clientX, e.clientY) ?? [])
      .map(({ path, h }) => ({ path, label: highlightLabel(h) }));
    showVerseMenu(
      { plugin, reader, key: hit.key, book: parsed.book, chapter: parsed.chapter, verse: parsed.verse, index, doc, highlights },
      { x: (fr?.left ?? 0) + e.clientX, y: (fr?.top ?? 0) + e.clientY },
    );
  };

  return reader.onSectionLoad((index, doc) => {
    doc.addEventListener("click", (e) => void onClick(e, index, doc).catch(console.error));
  });
}

export function showVerseMenu(ctx: VerseMenuContext, pos: { x: number; y: number }): void {
  const menu = new Menu();
  const hooked = (title: string, icon: string, fn?: (c: VerseMenuContext) => void | Promise<void>) =>
    menu.addItem((item) => {
      item.setTitle(title).setIcon(icon);
      if (fn) item.onClick(() => void Promise.resolve(fn(ctx)).catch(console.error));
      else {
        item.setDisabled(true);
        (item as unknown as { dom?: HTMLElement }).dom?.setAttribute("aria-label", "Coming soon");
      }
    });
  menu.addItem((item) =>
    item.setTitle("Open study page").setIcon("file-text").onClick(() => {
      void openStudyPage(ctx.plugin.app, ctx.book, ctx.chapter, ctx.verse).catch(console.error);
    }));
  for (const hl of ctx.highlights ?? []) {
    menu.addItem((item) =>
      item.setTitle(`Open highlight note: ${hl.label}`).setIcon("file-text").onClick(() => {
        void openHighlightNote(ctx.plugin, hl.path, false).catch(console.error);
      }));
  }
  hooked("Study notes", "book-open", verseMenuActions.studyNotes);
  hooked("Highlight", "highlighter", verseMenuActions.highlight);
  hooked("Highlight + note", "message-square", verseMenuActions.highlightNote);
  menu.addItem((item) =>
    item.setTitle("Copy reference").setIcon("copy").onClick(() => {
      void navigator.clipboard.writeText(ctx.key).then(() => new Notice(`Copied ${ctx.key}`));
    }));
  if (ctx.highlights?.length) menu.addSeparator();
  for (const hl of ctx.highlights ?? []) {
    menu.addItem((item) =>
      item.setTitle(`Delete highlight: ${hl.label}`).setIcon("trash-2").onClick(() => void deleteHighlight(ctx.plugin, hl.path)));
  }
  menu.showAtPosition(pos);
}

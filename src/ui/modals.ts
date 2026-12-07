import { App, Editor, FuzzySuggestModal, MarkdownFileInfo, MarkdownView, Modal, Notice } from "obsidian";
import type CatenaPlugin from "../main";
import { noteName, parseTyped } from "../core/canon";
import { formatVerseInsert, insertionText } from "../core/insertVerse";
import { parseVerseKey, versesInRange } from "../core/verses";
import type { Highlight } from "../core/highlight";
import type { BookInfo } from "../core/types";

/** Fuzzy picker over store.books(); calls `onPick` with the chosen book. */
export class OpenBookModal extends FuzzySuggestModal<BookInfo> {
  constructor(app: App, private books: BookInfo[], private onPick: (book: BookInfo) => void) {
    super(app);
    this.setPlaceholder("Open book…");
  }

  getItems(): BookInfo[] {
    return this.books;
  }

  getItemText(b: BookInfo): string {
    const label = b.name ?? b.title;
    if (b.kind === "bible") return `${label} — Bible`;
    return label === b.title ? (b.author ? `${label} — ${b.author}` : label) : `${label} — ${b.title}`;
  }

  onChooseItem(b: BookInfo): void {
    this.onPick(b);
  }
}

/** Lists highlight notes whose text could not be found again (`status: orphaned`), with links. */
export class OrphanedHighlightsModal extends Modal {
  constructor(app: App, private items: { path: string; h: Highlight }[]) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText("Orphaned highlights");
    const { contentEl } = this;
    contentEl.addClass("catena-orphans");
    if (!this.items.length) {
      contentEl.createEl("p", { text: "No orphaned highlights." });
      return;
    }
    contentEl.createEl("p", {
      cls: "catena-orphans-desc",
      text: `${this.items.length} highlight${this.items.length === 1 ? "" : "s"} whose text could not be found in the book. The notes are kept.`,
    });
    const list = contentEl.createEl("ul");
    const sorted = [...this.items].sort((a, b) => a.path.localeCompare(b.path));
    for (const { path, h } of sorted) {
      const li = list.createEl("li");
      const a = li.createEl("a", { cls: "internal-link", text: path.replace(/\.md$/, ""), href: path });
      a.onclick = (e) => {
        e.preventDefault();
        this.close();
        void this.app.workspace.openLinkText(path, "", "tab");
      };
      li.createDiv({ cls: "catena-orphans-quote", text: `${h.bookTitle}: “${h.quote.length > 140 ? h.quote.slice(0, 140) + "…" : h.quote}”` });
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/** Notes the plugin must never edit: study pages, book notes, anything under `_system/`. */
export function isProtectedNote(app: App, path: string): boolean {
  if (path.startsWith("_system/") || path.startsWith("Bible/") || path.startsWith("Books/")) return true;
  const file = app.vault.getFileByPath(path);
  const type = file ? app.metadataCache.getFileCache(file)?.frontmatter?.type : undefined;
  return type === "study-page" || type === "book";
}

/** Typed reference + translation picker; inserts a `[!bible]` callout at the cursor. */
export class InsertVerseModal extends Modal {
  private input!: HTMLInputElement;
  private select!: HTMLSelectElement;

  constructor(app: App, private plugin: CatenaPlugin, private editor: Editor, private translations: { id: string; label: string }[]) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText("Insert verse");
    const row = this.contentEl.createDiv({ cls: "catena-goto" });
    this.input = row.createEl("input", { type: "text", attr: { placeholder: "Rom 8:28-29" } });
    this.select = row.createEl("select", { cls: "dropdown" });
    // translations() lists the default translation first, so it is preselected
    for (const t of this.translations) this.select.createEl("option", { text: t.label, value: t.id });
    const go = row.createEl("button", { text: "Insert", cls: "mod-cta" });
    go.onclick = () => void this.submit();
    this.input.onkeydown = (e) => {
      if (e.key === "Enter") { e.preventDefault(); void this.submit(); }
    };
    this.input.focus();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private async submit(): Promise<void> {
    const target = parseTyped(this.input.value);
    if (!target) {
      new Notice(`Catena: cannot read "${this.input.value}" as a verse (try "Rom 8:28-29").`);
      return;
    }
    const id = this.select.value;
    const label = this.translations.find((t) => t.id === id)?.label ?? id;
    try {
      const map = await this.plugin.store.versemap(id);
      const first = versesInRange(map, target)[0];
      const v = first ? parseVerseKey(first) : null;
      const text = v && formatVerseInsert(target, map, label, noteName(v.book, v.chapter));
      if (!text) {
        new Notice(`Catena: ${this.input.value.trim()} is not in ${label}.`);
        return;
      }
      this.close();
      const from = this.editor.getCursor("from");
      const to = this.editor.getCursor("to");
      const before = this.editor.getLine(from.line).slice(0, from.ch);
      const after = this.editor.getLine(to.line).slice(to.ch);
      const prev = from.line > 0 ? this.editor.getLine(from.line - 1) : "";
      this.editor.replaceSelection(insertionText(before, after, text, prev));
    } catch (e) {
      console.error("Catena insert verse:", e);
      new Notice(`Catena: could not insert verse (${(e as Error).message}).`);
    }
  }
}

export async function openInsertVerse(plugin: CatenaPlugin, editor: Editor, ctx: MarkdownView | MarkdownFileInfo): Promise<void> {
  const path = ctx.file?.path;
  if (!path || isProtectedNote(plugin.app, path)) {
    new Notice("Catena: study pages, book notes and _system files are never edited. Insert into your own note.");
    return;
  }
  const translations = await plugin.store.translations().catch(() => []);
  if (!translations.length) {
    new Notice("Catena: no Bible translations found.");
    return;
  }
  new InsertVerseModal(plugin.app, plugin, editor, translations).open();
}

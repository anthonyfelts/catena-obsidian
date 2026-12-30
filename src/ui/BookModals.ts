/** Add a book, Edit and Remove. */
import { type App, Modal, Notice, Platform } from "obsidian";
import type CatenaPlugin from "../main";
import { BOOKS } from "../core/canon";
import type { BookInfo } from "../core/types";
import { type BookFile, currentKind, idForNewBook, inspectBook } from "../jobs/bookJob";
import type { BookKind } from "../jobs/pending";
import { removeFromVault } from "../jobs/removeBook";
import { flushEditors } from "../jobs/setup";
import { JobModal, plural } from "./JobModal";
import { readerLeaves } from "./ReaderView";

/** What the kind buttons say so far; null until the choice is complete. */
type KindState = { type: "one" | "several" | "other" | null; book: string };

function kindOf(s: KindState): BookKind | null {
  if (s.type === "one") return s.book ? { type: "commentary", book: s.book } : null;
  if (s.type === "several") return { type: "commentary", book: null };
  return s.type === "other" ? { type: "other" } : null;
}

function kindFields(el: HTMLElement, state: KindState, changed: () => void): void {
  el.createEl("h4", { text: "Kind" });
  const option = (type: "one" | "several" | "other", label: string, desc: string) => {
    const row = el.createEl("label", { cls: "catena-setup-option" });
    const input = row.createEl("input", { type: "radio", attr: { name: "catena-book-kind" } });
    input.checked = state.type === type;
    input.onchange = () => { state.type = type; changed(); };
    const text = row.createDiv();
    text.createDiv({ text: label });
    text.createDiv({ cls: "setting-item-description", text: desc });
    return { input, text };
  };
  const one = option("one", "Commentary on one Bible book", "References like “3:16” are read as that book.");
  const select = one.text.createEl("select", { cls: "dropdown" });
  select.createEl("option", { text: "Choose a book", value: "" });
  for (const b of BOOKS) select.createEl("option", { text: b, value: b });
  select.value = state.book;
  select.onchange = () => {
    state.book = select.value;
    state.type = "one";
    one.input.checked = true;
    changed();
  };
  option("several", "Commentary on several Bible books", "It names the Bible book itself, like “John 3:16”.");
  option("other", "Other book", "Its verse references appear in Cited in.");
}

class AddBookModal extends JobModal {
  private file: (BookFile & { fileName: string }) | null = null;
  private name = "";
  private kind: KindState = { type: null, book: "" };

  protected begin(): void {
    this.showForm();
  }

  protected showForm(): void {
    const el = this.fresh("Add a book");
    const pick = el.createEl("button", { text: this.file?.fileName ?? "Choose an EPUB file…" });
    const input = el.createEl("input", { type: "file", attr: { accept: ".epub" } });
    input.hide();
    pick.onclick = () => input.click();
    el.createEl("p", { cls: "setting-item-description", text: "Without copy protection. The file is copied into this vault and never leaves this computer." });

    el.createEl("h4", { text: "Title" });
    const title = el.createEl("input", { type: "text", cls: "catena-book-title", value: this.name, attr: { "aria-label": "Title" } });
    kindFields(el, this.kind, () => void update());

    const problem = el.createEl("p", { cls: "mod-warning" });
    const [, add] = this.buttons([
      { text: "Cancel", run: () => this.close() },
      { text: "Add", cta: true, run: () => void this.add() },
    ]);
    let token = 0;
    const update = async (error?: string) => {
      const t = ++token;
      add.disabled = true;
      const existing = this.file?.existing;
      const checked = this.file && !existing ? await idForNewBook(this.plugin.io, this.name) : null;
      if (t !== token || !this.isShowing) return;
      const text = error ?? (existing ? `This file is already in this vault as “${existing}”.` : checked && "problem" in checked ? checked.problem : "");
      problem.setText(text);
      add.disabled = !!text || !checked || !kindOf(this.kind);
    };
    title.oninput = () => { this.name = title.value.trim(); void update(); };
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return;
      this.file = null;
      pick.setText(f.name);
      try {
        const file = await inspectBook(this.plugin.io, await f.arrayBuffer(), await this.plugin.store.books(), f.name);
        this.file = { ...file, fileName: f.name };
        title.value = this.name = file.suggested;
        await update();
      } catch (e) {
        console.error("Catena: reading the chosen file:", e);
        await update((e as Error).message);
      }
    };
    void update();
  }

  private async add(): Promise<void> {
    const kind = kindOf(this.kind);
    if (!this.file || !kind) return;
    const r = await idForNewBook(this.plugin.io, this.name);
    if ("problem" in r) return this.showForm();
    await this.startBook({ id: r.id, name: this.name, kind, data: this.file.data });
  }
}

class EditBookModal extends JobModal {
  private kind: KindState | null = null;

  constructor(app: App, plugin: CatenaPlugin, private book: BookInfo, onDone?: () => void) {
    super(app, plugin, onDone);
  }

  protected begin(): void {
    void this.showForm().catch((e: Error) => {
      console.error(e);
      this.showError(e, () => this.begin());
    });
  }

  protected async showForm(): Promise<void> {
    if (!this.kind) {
      const k = await currentKind(this.plugin.io, this.book.bookId);
      this.kind = k.type === "other" ? { type: "other", book: "" } : { type: k.book ? "one" : "several", book: k.book ?? "" };
    }
    if (!this.isShowing) return;
    const state = this.kind;
    const name = this.book.name ?? this.book.title;
    const el = this.fresh(`Edit ${name}`);
    el.createEl("p", { text: "Correct what kind of book this is. It is imported again from the copy in your vault; your highlights, notes and corrected references are kept." });
    kindFields(el, state, () => { save.disabled = !kindOf(state); });
    const [, save] = this.buttons([
      { text: "Cancel", run: () => this.close() },
      {
        text: "Save", cta: true, run: () => {
          const kind = kindOf(state);
          if (kind) void this.startBook({ id: this.book.bookId, name, kind });
        },
      },
    ]);
  }
}

class RemoveModal extends Modal {
  constructor(app: App, private plugin: CatenaPlugin, private book: BookInfo, private onDone?: () => void) {
    super(app);
  }

  onOpen(): void {
    const { contentEl: el, book } = this;
    const name = book.name ?? book.title;
    const bible = book.kind === "bible";
    this.modalEl.addClass("catena-setup");
    this.setTitle(`Remove ${name}?`);
    el.createEl("p", { text: "These go to the trash:" });
    const list = el.createEl("ul");
    list.createEl("li", { text: "the copy of the EPUB in this vault" });
    list.createEl("li", { text: bible ? "its text in Compare and Go to verse, and any study notes and cross-references it has" : "its verse references, commentary and your corrected references" });
    if (!bible) list.createEl("li", { text: "its note in Books, unless you wrote something in it" });
    const highlights = this.plugin.highlights.forBook(book.bookId).filter(({ path }) => path.startsWith("Highlights/"));
    let also = false;
    if (highlights.length) {
      const row = el.createEl("label", { cls: "catena-setup-option" });
      const box = row.createEl("input", { type: "checkbox" });
      const text = row.createDiv();
      text.createDiv({ text: `Also remove ${plural(highlights.length, "highlight")}` });
      text.createDiv({ cls: "setting-item-description", text: "Otherwise they stay readable, and work in the book again if you add it with the same title." });
      box.onchange = () => { also = box.checked; };
    }
    const row = el.createDiv({ cls: "modal-button-container" });
    row.createEl("button", { text: "Cancel" }).onclick = () => this.close();
    const go = row.createEl("button", { text: "Remove", cls: "mod-warning" });
    go.onclick = async () => {
      go.disabled = true;
      try {
        const { noteKept } = await removeBook(this.plugin, book, also ? highlights.map((h) => h.path) : []);
        new Notice(`Catena: “${name}” was moved to the trash.${noteKept ? " Its note in Books was kept, because you wrote in it." : ""}`);
      } catch (e) {
        console.error("Catena: removing a book failed:", e);
        new Notice(`Catena: could not remove all of “${name}” (${(e as Error).message}). You can try again.`, 0);
      }
      this.close();
    };
  }

  onClose(): void {
    this.contentEl.empty();
    this.onDone?.();
  }
}

export async function removeBook(plugin: CatenaPlugin, book: BookInfo, highlights: string[]): Promise<{ noteKept: boolean }> {
  if (plugin.importRunning) throw new Error("another import is still running");
  plugin.importRunning = true;
  try {
    for (const leaf of readerLeaves(plugin, book.bookId)) leaf.detach();
    for (const path of highlights) {
      await flushEditors(plugin.app, path);
      await plugin.writer.trashHighlight(path);
    }
    return await removeFromVault(plugin.io, { kind: book.kind, id: book.bookId, notePath: book.notePath || null }, (p) => flushEditors(plugin.app, p));
  } finally {
    plugin.importRunning = false;
    plugin.booksChanged();
  }
}

/** Whether an import or removal may start; tells the user why not. */
export function ready(plugin: CatenaPlugin): boolean {
  if (!Platform.isDesktopApp) new Notice("Catena: this is done on a computer.");
  else if (plugin.importRunning) new Notice("Catena: another import is still running.");
  else if (plugin.pendingImport) plugin.openSetup(); // finish that one first
  else return true;
  return false;
}

export function openAddBook(plugin: CatenaPlugin, onDone?: () => void): void {
  if (!ready(plugin)) return;
  void plugin.store.settings().then((s) => s.default_translation, () => null).then((bible) => {
    if (bible) new AddBookModal(plugin.app, plugin, onDone).open();
    else plugin.openSetup(undefined, onDone); // books need a Bible first
  });
}

export function openEditBook(plugin: CatenaPlugin, book: BookInfo, onDone?: () => void): void {
  if (ready(plugin)) new EditBookModal(plugin.app, plugin, book, onDone).open();
}

export function openRemove(plugin: CatenaPlugin, book: BookInfo, onDone?: () => void): void {
  if (ready(plugin)) new RemoveModal(plugin.app, plugin, book, onDone).open();
}

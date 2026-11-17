import { App, FuzzySuggestModal, Modal } from "obsidian";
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
    const kind = b.kind === "bible" ? "Bible" : b.author ?? "";
    return kind ? `${b.title} — ${kind}` : b.title;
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

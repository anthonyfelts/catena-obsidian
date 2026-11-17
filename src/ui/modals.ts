import { App, FuzzySuggestModal } from "obsidian";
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

/** Books opened only to read their text (no reader view): a small cache with explicit release. */

export interface TextSection { id: string; createDocument?: () => Promise<Document>; resolveHref?(href: string): string }
export interface TextBook {
  sections: TextSection[];
  resolveHref(href: string): { index: number; anchor: (doc: Document) => Element | Range | number | null } | null;
  loadText?(href: string): Promise<string | null> | null;
  destroy?(): void;
}

type Entry<B> = { book: Promise<B>; docs: Map<number, Promise<Document>> };

export class BookTexts<B extends TextBook = TextBook> {
  /** Least recently used first. */
  private entries = new Map<string, Entry<B>>();

  constructor(private open: (bookId: string) => Promise<B>, private limit = 3) {}

  private entry(bookId: string): Entry<B> {
    let e = this.entries.get(bookId);
    if (e) {
      this.entries.delete(bookId);
    } else {
      const made: Entry<B> = { book: this.open(bookId), docs: new Map() };
      made.book.catch(() => { if (this.entries.get(bookId) === made) this.entries.delete(bookId); });
      e = made;
    }
    this.entries.set(bookId, e);
    for (const [id, old] of this.entries) {
      if (this.entries.size <= this.limit) break;
      this.entries.delete(id);
      drop(old);
    }
    return e;
  }

  book(bookId: string): Promise<B> {
    return this.entry(bookId).book;
  }

  /** The parsed document of spine item `index`. */
  async doc(bookId: string, index: number): Promise<Document> {
    const e = this.entry(bookId);
    let d = e.docs.get(index);
    if (!d) {
      d = e.book.then((b) => {
        const make = b.sections[index]?.createDocument;
        if (!make) throw new Error(`${bookId}: no section ${index}`);
        return make();
      });
      e.docs.set(index, d);
      d.catch(() => e.docs.delete(index));
      // a book's neighbouring files are rarely needed again: keep two
      if (e.docs.size > 2) e.docs.delete(e.docs.keys().next().value as number);
    }
    return d;
  }

  /** Close every book; later calls open them again. */
  release(): void {
    const all = [...this.entries.values()];
    this.entries.clear();
    all.forEach(drop);
  }
}

function drop(e: Entry<TextBook>): void {
  e.docs.clear();
  void e.book.then((b) => b.destroy?.()).catch(() => {});
}

/** In-memory index of highlight notes, fed from Obsidian's metadataCache frontmatter (pure). */
import { fromFrontmatter, type Highlight } from "./highlight";

export type IndexedHighlight = { path: string; h: Highlight };

const idOf = (path: string) => (path.split("/").pop() ?? path).replace(/\.md$/, "");

export class HighlightIndex {
  private byPath = new Map<string, Highlight>();
  private byVerse = new Map<string, Set<string>>();
  private listeners = new Set<(bookIds: string[]) => void>();

  get(path: string): Highlight | undefined {
    return this.byPath.get(path);
  }

  /** Index (or drop) a note from its frontmatter; returns the affected book ids. */
  set(path: string, fm: Record<string, unknown> | null | undefined): string[] {
    const h = fm ? fromFrontmatter(fm, idOf(path)) : null;
    return h ? this.put(path, h) : this.delete(path);
  }

  /** Index a Highlight directly (e.g. right after creating its note); the id follows the file name. */
  put(path: string, h: Highlight): string[] {
    const old = this.remove(path);
    const next = { ...h, id: idOf(path) };
    this.byPath.set(path, next);
    for (const k of next.verses) {
      let s = this.byVerse.get(k);
      if (!s) this.byVerse.set(k, (s = new Set()));
      s.add(path);
    }
    return this.emit(old ? [old.bookId, next.bookId] : [next.bookId]);
  }

  delete(path: string): string[] {
    const old = this.remove(path);
    return old ? this.emit([old.bookId]) : [];
  }

  rename(oldPath: string, newPath: string): string[] {
    const h = this.remove(oldPath);
    return h ? this.put(newPath, h) : [];
  }

  forBook(bookId: string): IndexedHighlight[] {
    const out: IndexedHighlight[] = [];
    for (const [path, h] of this.byPath) if (h.bookId === bookId) out.push({ path, h });
    return out;
  }

  forVerse(key: string): IndexedHighlight[] {
    return Array.from(this.byVerse.get(key) ?? [], (path) => ({ path, h: this.byPath.get(path)! }));
  }

  orphaned(): IndexedHighlight[] {
    const out: IndexedHighlight[] = [];
    for (const [path, h] of this.byPath) if (h.status === "orphaned") out.push({ path, h });
    return out;
  }

  onChange(cb: (bookIds: string[]) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private remove(path: string): Highlight | undefined {
    const h = this.byPath.get(path);
    if (!h) return undefined;
    this.byPath.delete(path);
    for (const k of h.verses) {
      const s = this.byVerse.get(k);
      s?.delete(path);
      if (s && !s.size) this.byVerse.delete(k);
    }
    return h;
  }

  private emit(bookIds: string[]): string[] {
    const ids = [...new Set(bookIds)];
    for (const cb of this.listeners) {
      try { cb(ids); } catch (e) { console.error(e); }
    }
    return ids;
  }
}

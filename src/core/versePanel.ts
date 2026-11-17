/** Pure helpers behind the verse panel: pagination, link backlinks index, cursor-to-verse. */

export const PAGE_SIZE = 20;

/** Page `n` (0-based) of `items`; `remaining` counts the items after that page. */
export function page<T>(items: readonly T[], perGroup = PAGE_SIZE, n = 0): { items: T[]; remaining: number } {
  const from = n * perGroup;
  const shown = items.slice(from, from + perGroup);
  return { items: shown, remaining: Math.max(0, items.length - from - shown.length) };
}

/** Group citations by book id, in first-seen order. */
export function groupCitesByBook<T extends { bookId: string }>(cites: readonly T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const c of cites) {
    const l = groups.get(c.bookId);
    if (l) l.push(c); else groups.set(c.bookId, [c]);
  }
  return groups;
}

/** Refs of spine item `spine` for which `keep` holds (the caller supplies the DOM-based test). */
export function refsInSpine<T extends { start: { spine: number } }>(refs: readonly T[], spine: number, keep: (r: T) => boolean): T[] {
  return refs.filter((r) => r.start.spine === spine && keep(r));
}

export type LinkLike = { link: string };
export type LinkCache = { path: string; links: LinkLike[] };

/** `Romans 8#^v28`, `Romans 8#^v28|alias`, `Bible/Romans/Romans 8.md#^v28` -> { name: "Romans 8", verse: 28 }. */
export function parseVerseLink(link: string): { name: string; verse: number } | null {
  const target = link.split("|")[0];
  const hash = target.indexOf("#");
  if (hash < 0) return null;
  const m = /^\^v(\d+)$/.exec(target.slice(hash + 1).trim());
  if (!m) return null;
  const name = (target.slice(0, hash).split("/").pop() ?? "").replace(/\.md$/, "").trim();
  return name ? { name, verse: Number(m[1]) } : null;
}

/** Obsidian resolves links case-insensitively. */
const slot = (name: string, verse: number) => `${name.toLowerCase()}\u0000${verse}`;

/** Paths of notes whose links target `<noteName>#^v<verse>` (each once, in input order). */
export function backlinksForVerse(linkCaches: readonly LinkCache[], noteName: string, verse: number): string[] {
  const out: string[] = [];
  for (const c of linkCaches) {
    if (c.links.some((l) => { const p = parseVerseLink(l.link); return p?.name.toLowerCase() === noteName.toLowerCase() && p.verse === verse; })) out.push(c.path);
  }
  return out;
}

/** Verse-link index built once from the metadata cache and updated per changed file. */
export class LinkIndex {
  private byPath = new Map<string, Set<string>>();
  private bySlot = new Map<string, Set<string>>();
  private listeners = new Set<() => void>();

  /**
   * Index a note's links. `excluded` notes (highlight notes, study pages) are skipped. Emits only
   * when the note's verse-link set actually changed.
   */
  set(path: string, links: readonly LinkLike[] | undefined, excluded: boolean): void {
    const before = this.byPath.get(path);
    const slots = new Set<string>();
    if (!excluded) {
      for (const l of links ?? []) {
        const p = parseVerseLink(l.link);
        if (p) slots.add(slot(p.name, p.verse));
      }
    }
    const same = before ? before.size === slots.size && [...slots].every((x) => before.has(x)) : slots.size === 0;
    if (same) return;
    this.drop(path);
    for (const s of slots) {
      let set = this.bySlot.get(s);
      if (!set) this.bySlot.set(s, (set = new Set()));
      set.add(path);
    }
    if (slots.size) this.byPath.set(path, slots);
    this.emit();
  }

  delete(path: string): void {
    if (this.drop(path)) this.emit();
  }

  rename(oldPath: string, newPath: string): void {
    const slots = this.byPath.get(oldPath);
    if (!slots) return;
    this.drop(oldPath);
    this.byPath.set(newPath, slots);
    for (const s of slots) this.bySlot.get(s)?.add(newPath) ?? this.bySlot.set(s, new Set([newPath]));
    this.emit();
  }

  forVerse(noteName: string, verse: number): string[] {
    return [...(this.bySlot.get(slot(noteName, verse)) ?? [])].sort();
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private drop(path: string): boolean {
    const slots = this.byPath.get(path);
    if (!slots) return false;
    this.byPath.delete(path);
    for (const s of slots) {
      const set = this.bySlot.get(s);
      set?.delete(path);
      if (set && !set.size) this.bySlot.delete(s);
    }
    return true;
  }

  private emit(): void {
    for (const cb of this.listeners) {
      try { cb(); } catch (e) { console.error(e); }
    }
  }
}

/**
 * Verse of the study-page line `lineNo` (0-based): the `^vN` block id on that line or, since the id
 * ends the verse's paragraph, on the nearest following line (within `reach` lines).
 */
export function verseAtLine(lines: readonly string[], lineNo: number, reach = 40): number | null {
  for (let i = Math.max(0, lineNo); i < lines.length && i <= lineNo + reach; i++) {
    const m = /\^v(\d+)\s*$/.exec(lines[i]);
    if (m) return Number(m[1]);
  }
  return null;
}

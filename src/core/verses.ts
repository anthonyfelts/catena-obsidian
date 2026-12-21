/** Pure verse helpers over a VerseMap. */
import { BOOKS, noteName } from "./canon";
import { parseVerseKey } from "./deeplink";
import type { Location, Target, VerseMap } from "./types";

export { parseVerseKey };

export function verseKey(book: string, chapter: number, verse: number): string {
  return `${book} ${chapter}:${verse}`;
}

const nums = (o: object | undefined): number[] => Object.keys(o ?? {}).map(Number).filter(Number.isFinite).sort((a, b) => a - b);

/** Keys of the verses present in `map` within the target range (omitted verses are skipped; crosses chapters). */
export function versesInRange(map: VerseMap, t: Target): string[] {
  const book = map.books[t.book];
  if (!book) return [];
  const out: string[] = [];
  for (const c of nums(book)) {
    if (c < t.chapter || c > t.chapter_end) continue;
    for (const v of nums(book[String(c)])) {
      if (c === t.chapter && v < t.verse) continue;
      if (c === t.chapter_end && v > t.verse_end) continue;
      out.push(verseKey(t.book, c, v));
    }
  }
  return out;
}

export type SectionVerse = { key: string; start: Location; end: Location };

/** Verses whose text starts in spine item `spine`, ordered by (book, chapter, verse). */
export function sectionVerses(map: VerseMap, spine: number): SectionVerse[] {
  const rows: (SectionVerse & { b: number; c: number; v: number })[] = [];
  for (const [book, chapters] of Object.entries(map.books)) {
    const b = BOOKS.indexOf(book);
    for (const [c, verses] of Object.entries(chapters)) {
      for (const [v, e] of Object.entries(verses)) {
        if (e.start.spine !== spine) continue;
        rows.push({ key: verseKey(book, Number(c), Number(v)), start: e.start, end: e.end, b: b < 0 ? 999 : b, c: Number(c), v: Number(v) });
      }
    }
  }
  rows.sort((x, y) => x.b - y.b || x.c - y.c || x.v - y.v);
  return rows.map(({ key, start, end }) => ({ key, start, end }));
}

const sectionCache = new WeakMap<VerseMap, Map<number, SectionVerse[]>>();

/**
 * sectionVerses memoized per (versemap object, spine). The Store hands back one object per translation until it
 * reloads, so a reload recomputes. The returned array is shared: callers must not mutate it.
 */
export function cachedSectionVerses(map: VerseMap, spine: number): SectionVerse[] {
  let bySpine = sectionCache.get(map);
  if (!bySpine) sectionCache.set(map, (bySpine = new Map()));
  let rows = bySpine.get(spine);
  if (!rows) bySpine.set(spine, (rows = sectionVerses(map, spine)));
  return rows;
}

/**
 * Last verse whose start is at or before the point. `cmp(loc)` is negative (or 0) when `loc`
 * is before (at) the point, positive when after. Binary search over document-ordered verses.
 */
export function verseAtPoint(verses: SectionVerse[], cmp: (loc: Location) => number): SectionVerse | null {
  let lo = 0, hi = verses.length - 1, found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cmp(verses[mid].start) <= 0) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return found < 0 ? null : verses[found];
}

/**
 * Verse shown at a point, with the book named as on study pages ("Psalm 23:4"); `cmp` as in verseAtPoint.
 * Between two verses (a chapter heading, say) it is the verse that follows.
 */
export function verseLabelAtPoint(verses: SectionVerse[], cmp: (loc: Location) => number): string | null {
  const hit = verseAtPoint(verses, cmp);
  const next = verses[hit ? verses.indexOf(hit) + 1 : 0];
  const shown = next && (!hit || cmp(hit.end) <= 0) ? next : hit;
  const v = shown && parseVerseKey(shown.key);
  return v ? `${noteName(v.book, v.chapter)}:${v.verse}` : null;
}

/** The `verses` of a new highlight (pure). */
import type { Location, Ref, VerseMap } from "./types";
import { parseVerseKey, verseAtPoint, verseKey, versesInRange, type SectionVerse } from "./verses";

/**
 * Bible: verse keys covered by a selection. `cmpStart(loc)` / `cmpEnd(loc)` compare a location to
 * the selection's start / (exclusive) end: negative before, 0 at, positive after. The first verse is
 * the one containing the start (or the first verse beginning inside the selection); the last is
 * the last verse beginning before the end. Keys come from `versesInRange` (same book) or, across a
 * book boundary, from the section's ordered verse list.
 */
export function bibleVerseKeys(
  map: VerseMap, verses: SectionVerse[], cmpStart: (l: Location) => number, cmpEnd: (l: Location) => number,
): string[] {
  const lastIdx = (() => {
    const v = verseAtPoint(verses, (l) => (cmpEnd(l) < 0 ? -1 : 1));
    return v ? verses.indexOf(v) : -1;
  })();
  if (lastIdx < 0) return [];
  const atStart = verseAtPoint(verses, cmpStart);
  const firstIdx = atStart ? verses.indexOf(atStart) : 0;
  if (firstIdx > lastIdx) return [];
  const f = parseVerseKey(verses[firstIdx].key);
  const l = parseVerseKey(verses[lastIdx].key);
  if (f && l && f.book === l.book) {
    const keys = versesInRange(map, { book: f.book, chapter: f.chapter, verse: f.verse, chapter_end: l.chapter, verse_end: l.verse });
    if (keys.length) return keys;
  }
  return verses.slice(firstIdx, lastIdx + 1).map((v) => v.key);
}

/**
 * Book: the first verse of the target of each (effective) reference that overlaps the selection,
 * deduplicated in document order. `cmp` orders two Locations.
 */
export function bookVerseKeys(refs: Ref[], start: Location, end: Location, cmp: (a: Location, b: Location) => number): string[] {
  const out: string[] = [];
  const hits = refs.filter((r) => cmp(r.start, end) < 0 && cmp(r.end, start) > 0);
  hits.sort((a, b) => cmp(a.start, b.start));
  for (const r of hits) {
    const k = verseKey(r.target.book, r.target.chapter, r.target.verse);
    if (!out.includes(k)) out.push(k);
  }
  return out;
}

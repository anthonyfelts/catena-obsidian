/** Pure builders behind the study-page sections (counts, chapter citation map, compare lines). */
import { effectiveRefs, matchOverrides, type BookCites } from "./refsindex";
import type { Ref, VerseMap } from "./types";
import { parseVerseKey, verseKey } from "./verses";

export type RowCounts = { highlights: number; cites: number; notes: number; xrefs: number };

export type RowSources = {
  highlights: (key: string) => readonly unknown[];
  cites: ReadonlyMap<string, readonly unknown[]>;
  dict?: ReadonlyMap<string, readonly unknown[]>;
  notes: Readonly<Record<string, readonly unknown[]>>;
  xrefs: Readonly<Record<string, readonly unknown[]>>;
};

export function verseRowCounts(key: string, src: RowSources): RowCounts {
  return {
    highlights: src.highlights(key).length,
    cites: (src.cites.get(key)?.length ?? 0) + (src.dict?.get(key)?.length ?? 0),
    notes: src.notes[key]?.length ?? 0,
    xrefs: src.xrefs[key]?.length ?? 0,
  };
}

export type ChapterCite = { bookId: string; ref: Ref };

/**
 * Effective citations of every verse of `book chapter`, across books, keyed by verse key. One pass
 * per book (overrides applied once) instead of `citationsFor` per verse. Retargeted refs are
 * expanded over the chapter's part of their range, capped at `maxVerse`.
 */
export function buildChapterCites(books: BookCites[], book: string, chapter: number, maxVerse = 200): Map<string, ChapterCite[]> {
  const out = new Map<string, ChapterCite[]>();
  const add = (key: string, c: ChapterCite) => {
    const l = out.get(key);
    if (l) l.push(c); else out.set(key, [c]);
  };
  const prefix = `${book} ${chapter}:`;
  for (const b of books) {
    const idKeys = new Map<string, string[]>();
    for (const [key, ids] of Object.entries(b.cites)) {
      if (!key.startsWith(prefix)) continue;
      for (const id of ids) {
        const l = idKeys.get(id);
        if (l) l.push(key); else idKeys.set(id, [key]);
      }
    }
    const matched = b.overrides.length ? matchOverrides(b.refs, b.overrides) : null;
    for (const eff of effectiveRefs(b.refs, b.overrides)) {
      const o = matched?.get(eff.id);
      if (o?.action === "retarget" && o.target) {
        const t = eff.target;
        if (t.book !== book || chapter < t.chapter || chapter > t.chapter_end) continue;
        const lo = chapter === t.chapter ? t.verse : 1;
        const hi = chapter === t.chapter_end ? t.verse_end : maxVerse;
        for (let v = lo; v <= hi; v++) add(verseKey(book, chapter, v), { bookId: b.bookId, ref: eff });
      } else {
        for (const key of idKeys.get(eff.id) ?? []) add(key, { bookId: b.bookId, ref: eff });
      }
    }
  }
  return out;
}

export type CompareLine = { id: string; label: string; text: string | null };

/** One line per translation, in the given order; `text` is null when the translation lacks the verse. */
export function compareLines(
  key: string, versemaps: Record<string, VerseMap | undefined>, translations: { id: string; label: string }[],
): CompareLine[] {
  const v = parseVerseKey(key);
  return translations.map(({ id, label }) => {
    const e = v ? versemaps[id]?.books[v.book]?.[String(v.chapter)]?.[String(v.verse)] : undefined;
    return { id, label, text: e ? e.text.trim() : null };
  });
}

export type SectionInfoLike = { text: string; lineStart: number; lineEnd: number };

/** Verse of a rendered section; null (render nothing) when there is no section info (embeds, previews). */
export function verseOfSectionInfo(info: SectionInfoLike | null, boldNumber: number | null): number | null {
  if (!info) return null;
  const lines = info.text.split("\n").slice(info.lineStart, info.lineEnd + 1);
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = /\^v(\d+)\s*$/.exec(lines[i]);
    if (m) return Number(m[1]);
  }
  return boldNumber;
}

/** True for the first non-frontmatter, non-blank section of the page; false without section info. */
export function isFirstContentSection(info: SectionInfoLike | null): boolean {
  if (!info) return false;
  const lines = info.text.split("\n");
  let i = 0;
  if (lines[0]?.trim() === "---") {
    const end = lines.findIndex((l, n) => n > 0 && l.trim() === "---");
    if (end >= 0) i = end + 1;
  }
  while (i < lines.length && lines[i].trim() === "") i++;
  return info.lineStart <= i;
}

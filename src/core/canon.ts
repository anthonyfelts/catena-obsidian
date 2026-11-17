import data from "../generated/canon.json";
import type { Target } from "./types";

interface CanonData {
  books: string[];
  aliases: Record<string, string>;
  noteNames: Record<string, string>;
  folders: Record<string, string>;
}

const canon = data as CanonData;

/** Same normalization as Python canon._key: trim, lowercase, drop one trailing '.', remove whitespace. */
function key(s: string): string {
  s = s.trim().toLowerCase();
  if (s.endsWith(".")) s = s.slice(0, -1);
  return s.replace(/\s+/g, "");
}

export const BOOKS: readonly string[] = canon.books;

export function resolveBook(token: string): string | null {
  const k = key(token);
  return Object.prototype.hasOwnProperty.call(canon.aliases, k) ? canon.aliases[k] : null;
}

export function noteName(book: string, chapter: number): string {
  return `${canon.noteNames[book] ?? book} ${chapter}`;
}

export function folder(book: string): string {
  return canon.folders[book] ?? book;
}

export function studyPagePath(book: string, chapter: number): string {
  return `Bible/${folder(book)}/${noteName(book, chapter)}.md`;
}

const SINGLE_CHAPTER = new Set(["Obadiah", "Philemon", "2 John", "3 John", "Jude"]);
const TYPED = /^(.*?)\s+(\d+)(?::(\d+))?(?:\s*[-–—]\s*(\d+)(?::(\d+))?)?$/;

/**
 * Typed reference: "Rom 8:28", "1 Cor 13:4-7", "Rev 2:1–3:22", "Ps 23" (verse 1),
 * "Jude 3" (single-chapter books take a verse). Invalid -> null.
 */
export function parseTyped(input: string): Target | null {
  const m = TYPED.exec((input ?? "").trim());
  if (!m) return null;
  const book = resolveBook(m[1]);
  if (!book) return null;
  const n = (s: string | undefined) => (s === undefined ? undefined : Number(s));
  const [a, b, c, d] = [n(m[2])!, n(m[3]), n(m[4]), n(m[5])];
  let chapter: number, verse: number, chapterEnd: number, verseEnd: number;
  if (b === undefined) {
    if (SINGLE_CHAPTER.has(book)) {
      // "Jude 3" / "Jude 3-5": verses of chapter 1
      if (d !== undefined) return null;
      chapter = chapterEnd = 1; verse = a; verseEnd = c ?? a;
    } else {
      if (c !== undefined) return null; // "Rom 8-9": no verse bounds to resolve
      chapter = chapterEnd = a; verse = verseEnd = 1;
    }
  } else {
    chapter = a; verse = b;
    if (c === undefined) { chapterEnd = chapter; verseEnd = verse; }
    else if (d === undefined) { chapterEnd = chapter; verseEnd = c; }
    else { chapterEnd = c; verseEnd = d; }
  }
  if (chapter < 1 || verse < 1 || chapterEnd < chapter || verseEnd < 1) return null;
  if (chapterEnd === chapter && verseEnd < verse) return null;
  return { book, chapter, verse, chapter_end: chapterEnd, verse_end: verseEnd };
}

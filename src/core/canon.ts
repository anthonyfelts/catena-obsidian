import data from "../generated/canon.json";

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

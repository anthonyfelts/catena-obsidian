/** `obsidian://catena?book=<id>&(href|cfi|loc|verse)=…` parsing and building (pure). */
import { resolveBook } from "./canon";
import type { Location } from "./types";

export type ReaderTarget = { href?: string; cfi?: string; loc?: Location; verse?: string };
export type DeepLink = { bookId: string; target?: ReaderTarget };

const isNat = (n: unknown, min: number) => typeof n === "number" && Number.isInteger(n) && n >= min;

export function isLocation(x: unknown): x is Location {
  if (!x || typeof x !== "object") return false;
  const l = x as Record<string, unknown>;
  return isNat(l.spine, 0) && typeof l.href === "string" && l.href !== "" &&
    typeof l.path === "string" && isNat(l.text, 1) && isNat(l.offset, 0);
}

/** "<Book> C:V" with any known alias; returns the canonical book name. */
export function parseVerseKey(s: string): { book: string; chapter: number; verse: number } | null {
  const m = /^\s*(.+?)\s+(\d+):(\d+)\s*$/.exec(s ?? "");
  if (!m) return null;
  const book = resolveBook(m[1]);
  const chapter = Number(m[2]), verse = Number(m[3]);
  if (!book || chapter < 1 || verse < 1) return null;
  return { book, chapter, verse };
}

function parseLoc(raw: string): Location | null {
  for (const s of [raw, safeDecode(raw)]) {
    if (s === null) continue;
    try {
      const v = JSON.parse(s);
      if (isLocation(v)) return { spine: v.spine, href: v.href, path: v.path, text: v.text, offset: v.offset };
    } catch { /* try the next form */ }
  }
  return null;
}

function safeDecode(s: string): string | null {
  try { return decodeURIComponent(s); } catch { return null; }
}

const KINDS = ["href", "cfi", "loc", "verse"] as const;

/** Protocol-handler params (already URL-decoded by Obsidian) -> link, or null when invalid. */
export function parseDeepLink(params: Record<string, string | undefined>): DeepLink | null {
  const bookId = params.book;
  if (typeof bookId !== "string" || !bookId.trim()) return null;
  const present = KINDS.filter((k) => params[k] !== undefined);
  if (present.length === 0) return { bookId };
  if (present.length > 1) return null;
  const kind = present[0];
  const raw = params[kind] as string;
  switch (kind) {
    case "href":
      return raw ? { bookId, target: { href: raw } } : null;
    case "cfi":
      return /^epubcfi\(.+\)$/.test(raw) ? { bookId, target: { cfi: raw } } : null;
    case "loc": {
      const loc = parseLoc(raw);
      return loc ? { bookId, target: { loc } } : null;
    }
    case "verse": {
      const v = parseVerseKey(raw);
      return v ? { bookId, target: { verse: `${v.book} ${v.chapter}:${v.verse}` } } : null;
    }
  }
}

/** Build a deep link; inverse of parseDeepLink. */
export function deepLink(bookId: string, target?: ReaderTarget): string {
  let q = `book=${encodeURIComponent(bookId)}`;
  if (target?.href) q += `&href=${encodeURIComponent(target.href)}`;
  else if (target?.cfi) q += `&cfi=${encodeURIComponent(target.cfi)}`;
  else if (target?.loc) q += `&loc=${encodeURIComponent(JSON.stringify(target.loc))}`;
  else if (target?.verse) q += `&verse=${encodeURIComponent(target.verse)}`;
  return `obsidian://catena?${q}`;
}

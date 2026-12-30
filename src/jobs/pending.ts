import { DICTIONARIES, type DictionaryId } from "../core/dictionary";
import type { LexiconId } from "../core/greek";

/** An import that was writing to the vault when Obsidian stopped, saved so it can be finished. */
export type BookKind = { type: "commentary"; /** null: several Bible books */ book: string | null } | { type: "other" };
export type PendingImport =
  /** Setup, or a change of the default Bible. */
  | { bible: string; greek: boolean }
  /** Another translation. */
  | { translation: string }
  | { book: string; name: string; kind: BookKind }
  | { lexicon: LexiconId }
  | { dictionary: DictionaryId };

export function parseKind(x: unknown): BookKind | null {
  const k = x as { type?: unknown; book?: unknown } | null | undefined;
  if (k?.type === "other") return { type: "other" };
  if (k?.type === "commentary" && (k.book === null || typeof k.book === "string")) return { type: "commentary", book: k.book };
  return null;
}

export function parsePending(x: unknown): PendingImport | null {
  const p = x as Record<string, unknown> | null | undefined;
  if (typeof p?.bible === "string") return { bible: p.bible, greek: p.greek === true };
  if (typeof p?.translation === "string") return { translation: p.translation };
  if (p?.lexicon === "bdag" || p?.lexicon === "abbott-smith") return { lexicon: p.lexicon };
  const dictionary = DICTIONARIES.find((d) => d === p?.dictionary);
  if (dictionary) return { dictionary };
  const kind = parseKind(p?.kind);
  if (typeof p?.book === "string" && typeof p.name === "string" && kind) return { book: p.book, name: p.name, kind };
  return null;
}

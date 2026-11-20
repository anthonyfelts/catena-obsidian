/** Pure helpers over detected Scripture references and the owner's corrections. */
import { parseVerseKey } from "./deeplink";
import type { CitesFile, Override, Ref, Target } from "./types";

export type ParsedRefId = { spine: number; path: string; text: number; offset: number };

/** `<spine>:<path>:<text>:<offset>`; the path may itself contain ':' (e.g. `epub:switch`). */
export function parseRefId(id: string): ParsedRefId {
  const parts = id.split(":");
  if (parts.length < 4) throw new Error(`bad ref id: ${id}`);
  return {
    spine: Number(parts[0]),
    path: parts.slice(1, -2).join(":"),
    text: Number(parts[parts.length - 2]),
    offset: Number(parts[parts.length - 1]),
  };
}

export function isGuessed(ref: { confidence: string }): boolean {
  return ref.confidence === "default" || ref.confidence === "local";
}

function pathKey(id: string): string | null {
  try {
    const p = parseRefId(id);
    return `${p.spine}\u0000${p.path}`;
  } catch {
    return null;
  }
}

/**
 * The override applying to each ref (by ref id). An override whose id no longer exists matches
 * a ref with the same spine+path and the same label (each such override is used once).
 */
export function matchOverrides(refs: Ref[], overrides: Override[]): Map<string, Override> {
  const out = new Map<string, Override>();
  if (!overrides.length) return out;
  const ids = new Set(refs.map((r) => r.id));
  const byId = new Map<string, Override>();
  const orphans = new Map<string, Override[]>();
  for (const o of overrides) {
    if (ids.has(o.ref_id)) {
      byId.set(o.ref_id, o);
      continue;
    }
    const pk = pathKey(o.ref_id);
    if (pk === null) continue;
    const k = `${pk}\u0000${o.label}`;
    const list = orphans.get(k);
    if (list) list.push(o); else orphans.set(k, [o]);
  }
  for (const r of refs) {
    const exact = byId.get(r.id);
    if (exact) { out.set(r.id, exact); continue; }
    const pk = pathKey(r.id);
    const list = pk === null ? undefined : orphans.get(`${pk}\u0000${r.label}`);
    const o = list?.shift();
    if (o) out.set(r.id, o);
  }
  return out;
}

/** Refs with the owner's corrections applied; retargeted refs become `named` (owner-confirmed). */
export function effectiveRefs(refs: Ref[], overrides: Override[]): Ref[] {
  const m = matchOverrides(refs, overrides);
  if (!m.size) return refs.slice();
  const out: Ref[] = [];
  for (const r of refs) {
    const o = m.get(r.id);
    if (!o) out.push(r);
    else if (o.action === "retarget" && o.target) out.push({ ...r, target: o.target, confidence: "named" });
    else if (o.action !== "remove") out.push(r);
  }
  return out;
}

function inRange(t: Target, chapter: number, verse: number): boolean {
  if (chapter < t.chapter || chapter > t.chapter_end) return false;
  if (chapter === t.chapter && verse < t.verse) return false;
  if (chapter === t.chapter_end && verse > t.verse_end) return false;
  return true;
}

export type BookCites = { bookId: string; cites: CitesFile; refs: Ref[]; overrides: Override[] };

/** Every effective citation of verse `key` across books, with corrections applied. */
export function citationsFor(key: string, books: BookCites[]): { bookId: string; ref: Ref }[] {
  const v = parseVerseKey(key);
  if (!v) return [];
  const out: { bookId: string; ref: Ref }[] = [];
  for (const b of books) {
    const matched = matchOverrides(b.refs, b.overrides);
    const ids = new Set(b.cites[key] ?? []);
    for (const eff of effectiveRefs(b.refs, b.overrides)) {
      const o = matched.get(eff.id);
      const retargeted = o?.action === "retarget" && o.target;
      const hit = retargeted
        ? eff.target.book === v.book && inRange(eff.target, v.chapter, v.verse)
        : ids.has(eff.id);
      if (hit) out.push({ bookId: b.bookId, ref: eff });
    }
  }
  return out;
}

/** "Daniel 2:28", "Daniel 2:28–30", "Revelation 2:1–3:22". */
export function targetLabel(t: Target): string {
  const head = `${t.book} ${t.chapter}:${t.verse}`;
  if (t.chapter_end !== t.chapter) return `${head}–${t.chapter_end}:${t.verse_end}`;
  if (t.verse_end !== t.verse) return `${head}–${t.verse_end}`;
  return head;
}

/** "Romans 8:28–29" for verse keys in reading order (first..last); "" when empty. */
export function versesLabel(verses: string[]): string {
  if (!verses.length) return "";
  const a = parseVerseKey(verses[0]);
  const b = parseVerseKey(verses[verses.length - 1]);
  if (!a || !b || a.book !== b.book) return verses.length > 1 ? `${verses[0]}–${verses[verses.length - 1]}` : verses[0];
  return targetLabel({ book: a.book, chapter: a.chapter, verse: a.verse, chapter_end: b.chapter, verse_end: b.verse });
}

/** Source label of a Bible highlight: "NASB 2020, Romans 8:28–29" (just the title without verses). */
export function bibleSourceLabel(title: string, verses: string[]): string {
  return verses.length ? `${title}, ${versesLabel(verses)}` : title;
}

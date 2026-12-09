/** Pure line-level detection for the Live Preview study rows (no Obsidian imports). */
import { REGION_END, REGION_START } from "./verify";

/** Book and chapter of a study page, read from its leading frontmatter; null for any other note. */
export function studyPageOf(lines: readonly string[]): { book: string; chapter: number } | null {
  if (lines[0]?.trim() !== "---") return null;
  let type: string | null = null;
  let book: string | null = null;
  let chapter: number | null = null;
  let closed = false;
  for (let i = 1; i < lines.length && !closed; i++) {
    const line = lines[i].trim();
    if (line === "---") closed = true;
    if (line.startsWith("type:")) type = line.slice("type:".length).trim();
    else if (line.startsWith("book:")) book = unquote(line.slice("book:".length).trim());
    else if (line.startsWith("chapter:")) {
      const m = /^\d+$/.exec(line.slice("chapter:".length).trim());
      if (m) chapter = Number(m[0]);
    }
  }
  if (!closed || type !== "study-page" || !book || chapter === null) return null;
  return { book, chapter };
}

function unquote(v: string): string {
  return v.length >= 2 && (v[0] === '"' || v[0] === "'") && v[v.length - 1] === v[0] ? v.slice(1, -1) : v;
}

/** 0-based index of the REGION_START line, or null when the note has none. */
export function regionStartLine(lines: readonly string[]): number | null {
  const i = lines.findIndex((l) => l.trim() === REGION_START);
  return i === -1 ? null : i;
}

/** Verse-marker lines (`^vN`) inside the generated region, in order; [] without a closed region. */
export function verseLines(lines: readonly string[]): { line: number; verse: number }[] {
  const start = regionStartLine(lines);
  if (start === null) return [];
  let end = -1;
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i].trim() === REGION_END) {
      end = i;
      break;
    }
  }
  if (end === -1) return [];
  const out: { line: number; verse: number }[] = [];
  for (let i = start + 1; i < end; i++) {
    const m = /\^v(\d+)\s*$/.exec(lines[i]);
    if (m) out.push({ line: i, verse: Number(m[1]) });
  }
  return out;
}

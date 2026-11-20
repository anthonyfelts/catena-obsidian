/** Pure formatter for the Insert verse command. */
import { noteName as studyNoteName } from "./canon";
import { parseVerseKey, versesInRange } from "./verses";
import type { Target, VerseMap } from "./types";

/** "Romans 8:28", "Romans 8:28–29", "Romans 8:38–9:2" ("Psalm 23:1": note-style book name). */
export function displayRef(t: Target): string {
  const book = studyNoteName(t.book, t.chapter).slice(0, -` ${t.chapter}`.length);
  const start = `${t.chapter}:${t.verse}`;
  if (t.chapter_end !== t.chapter) return `${book} ${start}–${t.chapter_end}:${t.verse_end}`;
  if (t.verse_end !== t.verse) return `${book} ${start}–${t.verse_end}`;
  return `${book} ${start}`;
}

/**
 * Callout text (no trailing newline): first line links to the first present verse of the range on `noteName`
 * (the study page of that verse's chapter). Omitted verses are skipped; null when none are present.
 */
export function formatVerseInsert(target: Target, map: VerseMap, label: string, noteName: string): string | null {
  const keys = versesInRange(map, target);
  const first = keys.length ? parseVerseKey(keys[0]) : null;
  if (!first) return null;
  const texts = keys.map((k) => {
    const v = parseVerseKey(k)!;
    return (map.books[v.book]?.[String(v.chapter)]?.[String(v.verse)]?.text ?? "").replace(/\s+/g, " ").trim();
  });
  return `> [!bible] [[${noteName}#^v${first.verse}|${displayRef(target)}]] (${label})\n> ${texts.join(" ")}`;
}

/**
 * Text to insert for a callout. `before`: line text before the cursor/selection start; `after`: line text after the
 * selection end. The callout always sits on its own line(s); text after it becomes a separate paragraph so Markdown
 * does not treat it as a lazy continuation of the callout. `prevLine`: the line above the cursor's line.
 */
export function insertionText(before: string, after: string, callout: string, prevLine = ""): string {
  // At column 0 right below a blockquote/callout line, a blank line keeps the new callout from merging into it.
  const head = before.length ? "\n\n" : /^\s*>/.test(prevLine) ? "\n" : "";
  const tail = after.length ? "\n\n" : "\n";
  return head + callout + tail;
}

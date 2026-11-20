import { describe, expect, it } from "vitest";
import { parseTyped } from "../src/core/canon";
import { formatVerseInsert, insertionText } from "../src/core/insertVerse";
import type { Location, VerseMap } from "../src/core/types";

const loc: Location = { spine: 1, href: "s.xhtml", path: "/p", text: 1, offset: 0 };
function mkMap(book: string, chapters: Record<number, Record<number, string>>): VerseMap {
  const books: Record<string, Record<string, Record<string, any>>> = { [book]: {} };
  for (const [c, vs] of Object.entries(chapters)) {
    books[book][c] = {};
    for (const [v, text] of Object.entries(vs)) books[book][c][v] = { text, start: loc, end: loc, heading: null };
  }
  return { translation: "t", label: "T", books };
}
const t = (s: string) => parseTyped(s)!;

describe("formatVerseInsert", () => {
  const rom = mkMap("Romans", { 8: { 28: "All things.", 29: "For whom." }, 9: { 1: "I speak." } });
  it("single verse", () => {
    expect(formatVerseInsert(t("Rom 8:28"), rom, "NASB 2020", "Romans 8")).toBe(
      "> [!bible] [[Romans 8#^v28|Romans 8:28]] (NASB 2020)\n> All things.");
  });
  it("range joins texts with a space", () => {
    expect(formatVerseInsert(t("Rom 8:28-29"), rom, "NASB 2020", "Romans 8")).toBe(
      "> [!bible] [[Romans 8#^v28|Romans 8:28–29]] (NASB 2020)\n> All things. For whom.");
  });
  it("cross-chapter range", () => {
    expect(formatVerseInsert(t("Rom 8:29-9:1"), rom, "ESV 2007", "Romans 8")).toBe(
      "> [!bible] [[Romans 8#^v29|Romans 8:29–9:1]] (ESV 2007)\n> For whom. I speak.");
  });
  it("omitted verses are skipped; link targets first present verse", () => {
    const m = mkMap("Romans", { 8: { 29: "For whom." } });
    expect(formatVerseInsert(t("Rom 8:28-29"), m, "NKJV", "Romans 8")).toBe(
      "> [!bible] [[Romans 8#^v29|Romans 8:28–29]] (NKJV)\n> For whom.");
  });
  it("all absent -> null", () => {
    expect(formatVerseInsert(t("Rom 8:1"), rom, "NKJV", "Romans 8")).toBeNull();
  });
  it("Psalms uses singular note-style name", () => {
    const m = mkMap("Psalms", { 23: { 1: "The LORD." } });
    expect(formatVerseInsert(t("Ps 23"), m, "ESV 2007", "Psalm 23")).toBe(
      "> [!bible] [[Psalm 23#^v1|Psalm 23:1]] (ESV 2007)\n> The LORD.");
  });
});

describe("whitespace normalization", () => {
  it("keeps the callout to one text line", () => {
    const m = mkMap("Romans", { 8: { 28: "All  things\n work.  " } });
    expect(formatVerseInsert(t("Rom 8:28"), m, "NKJV", "Romans 8")).toBe(
      "> [!bible] [[Romans 8#^v28|Romans 8:28]] (NKJV)\n> All things work.");
  });
});

describe("insertionText", () => {
  const c = "> [!bible] x\n> y";
  it("empty line", () => expect(insertionText("", "", c)).toBe(`${c}\n`));
  it("column 0 of a non-empty line", () => expect(insertionText("", "text", c)).toBe(`${c}\n\n`));
  it("mid-line", () => expect(insertionText("abc ", "def", c)).toBe(`\n\n${c}\n\n`));
  it("end of line", () => expect(insertionText("abc", "", c)).toBe(`\n\n${c}\n`));
  it("selection with text after it", () => expect(insertionText("see ", " more", c)).toBe(`\n\n${c}\n\n`));
  it("column 0 right after a callout: blank line so the callouts stay separate", () =>
    expect(insertionText("", "", c, "> y")).toBe(`\n${c}\n`));
  it("column 0 after an indented blockquote line", () =>
    expect(insertionText("", "text", c, "  > quote")).toBe(`\n${c}\n\n`));
  it("column 0 after a plain line or a blank line: no extra blank line", () => {
    expect(insertionText("", "", c, "plain")).toBe(`${c}\n`);
    expect(insertionText("", "", c, "")).toBe(`${c}\n`);
  });
  it("twice in a row yields two separate callouts", () => {
    const first = insertionText("", "", c, "");
    const doc = first; // cursor now on the empty last line
    const lines = doc.split("\n");
    const second = insertionText("", "", c, lines[lines.length - 2]);
    expect(doc + second).toBe(`${c}\n\n${c}\n`);
  });
});

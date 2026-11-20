import { describe, expect, it } from "vitest";
import { parseTyped } from "../src/core/canon";
import { formatVerseInsert } from "../src/core/insertVerse";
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

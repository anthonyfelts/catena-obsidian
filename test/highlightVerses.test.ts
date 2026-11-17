import { describe, expect, it } from "vitest";
import { bibleVerseKeys, bookVerseKeys } from "../src/core/highlightVerses";
import type { Location, Ref, VerseMap } from "../src/core/types";
import { sectionVerses } from "../src/core/verses";

// Synthetic section: one paragraph per verse, position = offset in a single flat axis.
const at = (offset: number, spine = 5): Location => ({ spine, href: "r.xhtml", path: "/p", text: 1, offset });
const entry = (s: number, e: number, spine = 5) => ({ text: "x", start: at(s, spine), end: at(e, spine), heading: null });
const map: VerseMap = {
  translation: "t", label: "T",
  books: {
    Romans: { "8": { "27": entry(0, 10), "28": entry(10, 20), "29": entry(20, 30), "30": entry(30, 40) } },
    "1 Corinthians": { "1": { "1": entry(50, 60) } },
  },
};
const verses = sectionVerses(map, 5);
const cmpTo = (point: number) => (l: Location) => l.offset - point;

describe("bibleVerseKeys", () => {
  it("Rom 8:28–29 selection lists both verses", () => {
    expect(bibleVerseKeys(map, verses, cmpTo(12), cmpTo(25))).toEqual(["Romans 8:28", "Romans 8:29"]);
  });
  it("selection inside one verse", () => {
    expect(bibleVerseKeys(map, verses, cmpTo(11), cmpTo(15))).toEqual(["Romans 8:28"]);
  });
  it("end exactly at the start of the next verse excludes it (end is exclusive)", () => {
    expect(bibleVerseKeys(map, verses, cmpTo(10), cmpTo(20))).toEqual(["Romans 8:28"]);
  });
  it("start before the first verse of the section (heading) begins at the first verse", () => {
    const v = sectionVerses({ ...map, books: { Romans: { "8": { "28": entry(10, 20), "29": entry(20, 30) } } } }, 5);
    expect(bibleVerseKeys(map, v, cmpTo(2), cmpTo(15))).toEqual(["Romans 8:28"]);
  });
  it("crossing into another book lists verses in document order", () => {
    expect(bibleVerseKeys(map, verses, cmpTo(35), cmpTo(55))).toEqual(["Romans 8:30", "1 Corinthians 1:1"]);
  });
  it("selection with no verse before its end gives nothing", () => {
    const v = sectionVerses({ ...map, books: { Romans: { "8": { "28": entry(10, 20) } } } }, 5);
    expect(bibleVerseKeys(map, v, cmpTo(1), cmpTo(5))).toEqual([]);
  });
});

const ref = (id: string, s: number, e: number, book: string, chapter: number, verse: number, spine = 5): Ref => ({
  id, start: at(s, spine), end: at(e, spine), label: id, confidence: "named", snippet: "",
  target: { book, chapter, verse, chapter_end: chapter, verse_end: verse + 2 },
});
const cmp = (a: Location, b: Location) => a.spine - b.spine || a.offset - b.offset;

describe("bookVerseKeys", () => {
  const refs = [
    ref("a", 0, 5, "Daniel", 2, 28),
    ref("b", 10, 15, "Revelation", 1, 1),
    ref("c", 18, 25, "Daniel", 2, 28),
    ref("d", 30, 35, "Genesis", 1, 1),
    ref("e", 12, 14, "Revelation", 1, 1, 6),
  ];
  it("first verse of each effective ref target inside the selection, deduplicated, in order", () => {
    expect(bookVerseKeys(refs, at(8), at(20), cmp)).toEqual(["Revelation 1:1", "Daniel 2:28"]);
  });
  it("refs touching only the boundary are excluded", () => {
    expect(bookVerseKeys(refs, at(5), at(10), cmp)).toEqual([]);
  });
  it("partially selected ref counts", () => {
    expect(bookVerseKeys(refs, at(33), at(40), cmp)).toEqual(["Genesis 1:1"]);
  });
});

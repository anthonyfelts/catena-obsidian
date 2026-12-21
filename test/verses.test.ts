import { describe, expect, it } from "vitest";
import { parseTyped } from "../src/core/canon";
import { cachedSectionVerses, verseLabelAtPoint, parseVerseKey, sectionVerses, verseAtPoint, verseKey, versesInRange } from "../src/core/verses";
import type { Location, Target, VerseMap } from "../src/core/types";

const loc = (spine: number, n: number): Location => ({ spine, href: `s${spine}.xhtml`, path: "/p", text: 1, offset: n });
function mkMap(chapters: Record<number, number[]>, book = "Revelation", spine = 3): VerseMap {
  const ch: Record<string, Record<string, any>> = {};
  let n = 0;
  for (const [c, vs] of Object.entries(chapters)) {
    ch[c] = {};
    for (const v of vs) ch[c][String(v)] = { text: "x", start: loc(spine, n++), end: loc(spine, n++), heading: null };
  }
  return { translation: "t", label: "T", books: { [book]: ch } };
}
const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

describe("verse keys", () => {
  it("round-trips", () => {
    expect(verseKey("Psalms", 23, 1)).toBe("Psalms 23:1");
    expect(parseVerseKey("Psalms 23:1")).toEqual({ book: "Psalms", chapter: 23, verse: 1 });
    expect(parseVerseKey("nope")).toBeNull();
  });
});

describe("versesInRange", () => {
  it("crosses chapters: Rev 2:1-3:22 = 51 keys", () => {
    const map = mkMap({ 2: range(29), 3: range(22) });
    const t: Target = { book: "Revelation", chapter: 2, verse: 1, chapter_end: 3, verse_end: 22 };
    const keys = versesInRange(map, t);
    expect(keys).toHaveLength(51);
    expect(keys[0]).toBe("Revelation 2:1");
    expect(keys[28]).toBe("Revelation 2:29");
    expect(keys[29]).toBe("Revelation 3:1");
    expect(keys[50]).toBe("Revelation 3:22");
  });
  it("skips omitted verses", () => {
    const map = mkMap({ 17: range(27).filter((v) => v !== 21) }, "Matthew");
    const keys = versesInRange(map, { book: "Matthew", chapter: 17, verse: 19, chapter_end: 17, verse_end: 23 });
    expect(keys).toEqual(["Matthew 17:19", "Matthew 17:20", "Matthew 17:22", "Matthew 17:23"]);
  });
  it("single verse and unknown book", () => {
    const map = mkMap({ 1: [1, 2] });
    expect(versesInRange(map, { book: "Revelation", chapter: 1, verse: 2, chapter_end: 1, verse_end: 2 })).toEqual(["Revelation 1:2"]);
    expect(versesInRange(map, { book: "Jude", chapter: 1, verse: 2, chapter_end: 1, verse_end: 2 })).toEqual([]);
  });
});

describe("sectionVerses / verseAtPoint", () => {
  it("filters by spine and sorts numerically", () => {
    const map = mkMap({ 10: [2, 10, 1], 9: [1] }, "Romans", 5);
    map.books["John"] = { 1: { 1: { text: "", start: loc(6, 0), end: loc(6, 1), heading: null } } as any };
    const sv = sectionVerses(map, 5);
    expect(sv.map((v) => v.key)).toEqual(["Romans 9:1", "Romans 10:1", "Romans 10:2", "Romans 10:10"]);
  });
  it("picks the last verse starting at or before the point", () => {
    const map = mkMap({ 1: range(10) });
    const sv = sectionVerses(map, 3);
    const at = (p: number) => verseAtPoint(sv, (l) => l.offset - p)?.key;
    expect(at(-1)).toBeUndefined();
    expect(at(0)).toBe("Revelation 1:1");
    expect(at(3)).toBe("Revelation 1:2");
    expect(at(4)).toBe("Revelation 1:3");
    expect(at(1000)).toBe("Revelation 1:10");
    expect(verseAtPoint([], () => 0)).toBeNull();
  });
});

describe("verseLabelAtPoint", () => {
  // each verse covers [2n, 2n+1); a chapter heading sits between chapters
  const sv = sectionVerses(mkMap({ 22: [1, 2], 23: [1, 2] }, "Psalms"), 3);
  const at = (p: number) => verseLabelAtPoint(sv, (l) => l.offset - p);
  it("names the verse at the point, with the book as study pages have it", () => {
    expect(at(0)).toBe("Psalm 22:1");
    expect(at(2.5)).toBe("Psalm 22:2");
    expect(at(6)).toBe("Psalm 23:2");
  });
  it("on a chapter heading names the verse below it", () => {
    expect(at(-1)).toBe("Psalm 22:1");
    expect(at(3.5)).toBe("Psalm 23:1");
  });
  it("after the last verse keeps it; no verses gives null", () => {
    expect(at(99)).toBe("Psalm 23:2");
    expect(verseLabelAtPoint([], () => 0)).toBeNull();
  });
});

describe("parseTyped", () => {
  const T = (book: string, c: number, v: number, ce = c, ve = v): Target => ({ book, chapter: c, verse: v, chapter_end: ce, verse_end: ve });
  it("parses common forms", () => {
    expect(parseTyped("Rom 8:28")).toEqual(T("Romans", 8, 28));
    expect(parseTyped("1 Cor 13:4-7")).toEqual(T("1 Corinthians", 13, 4, 13, 7));
    expect(parseTyped("1 Cor 13:4–7")).toEqual(T("1 Corinthians", 13, 4, 13, 7));
    expect(parseTyped("I John 1:9")).toEqual(T("1 John", 1, 9));
    expect(parseTyped("Rev 2:1–3:22")).toEqual(T("Revelation", 2, 1, 3, 22));
    expect(parseTyped("Rev 2:1-3:22")).toEqual(T("Revelation", 2, 1, 3, 22));
    expect(parseTyped("Ps 23")).toEqual(T("Psalms", 23, 1));
    expect(parseTyped("  ps. 119:176 ")).toEqual(T("Psalms", 119, 176));
  });
  it("single-chapter books take a verse", () => {
    expect(parseTyped("Jude 3")).toEqual(T("Jude", 1, 3));
    expect(parseTyped("Jude 3-5")).toEqual(T("Jude", 1, 3, 1, 5));
    expect(parseTyped("Philemon 10")).toEqual(T("Philemon", 1, 10));
    expect(parseTyped("3 John 4")).toEqual(T("3 John", 1, 4));
    expect(parseTyped("Obadiah 1:3")).toEqual(T("Obadiah", 1, 3));
  });
  it("rejects invalid input", () => {
    for (const s of ["", "Rom", "Foo 1:1", "Rom 0:1", "Rom 8:0", "Rom 8:5-3", "Rom 8:", "Rom x", "8:28", "Rom 3:1-2:5"]) {
      expect(parseTyped(s), s).toBeNull();
    }
  });
});

describe("cachedSectionVerses", () => {
  it("computes once per (versemap, spine) and recomputes for a reloaded versemap", () => {
    const map = mkMap({ 1: [1, 2] }, "Romans", 5);
    const a = cachedSectionVerses(map, 5);
    expect(a).toEqual(sectionVerses(map, 5));
    expect(cachedSectionVerses(map, 5)).toBe(a);
    expect(cachedSectionVerses(map, 6)).toEqual([]);
    const reloaded = mkMap({ 1: [1, 2, 3] }, "Romans", 5);
    expect(cachedSectionVerses(reloaded, 5)).toHaveLength(3);
  });
});

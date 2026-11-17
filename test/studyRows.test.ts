import { describe, expect, it } from "vitest";
import { buildChapterCites, compareLines, verseRowCounts } from "../src/core/studyRows";
import { citationsFor, parseRefId, type BookCites } from "../src/core/refsindex";
import type { Confidence, Override, Ref, Target, VerseMap } from "../src/core/types";

const loc = (spine: number, path: string, text = 1, offset = 0) => ({ spine, href: `s${spine}.xhtml`, path, text, offset });
const tgt = (book: string, chapter: number, verse: number, verse_end = verse): Target =>
  ({ book, chapter, verse, chapter_end: chapter, verse_end });
function mk(id: string, target: Target, confidence: Confidence = "named"): Ref {
  const p = parseRefId(id);
  return { id, start: loc(p.spine, p.path, p.text, p.offset), end: loc(p.spine, p.path, p.text, p.offset + 5), label: "x", target, confidence, snippet: "s" };
}

describe("verseRowCounts", () => {
  it("counts each source for the verse key", () => {
    const src = {
      highlights: (k: string) => (k === "Romans 8:28" ? [1, 2] : []),
      cites: new Map([["Romans 8:28", [1, 2, 3]]]),
      notes: { "Romans 8:28": [1] } as Record<string, unknown[]>,
      xrefs: {} as Record<string, unknown[]>,
    };
    expect(verseRowCounts("Romans 8:28", src)).toEqual({ highlights: 2, cites: 3, notes: 1, xrefs: 0 });
    expect(verseRowCounts("Romans 8:29", src)).toEqual({ highlights: 0, cites: 0, notes: 0, xrefs: 0 });
  });
});

describe("buildChapterCites", () => {
  const a = mk("1:/p[1]:1:10", tgt("Romans", 8, 28));
  const b = mk("1:/p[1]:1:40", tgt("Romans", 8, 29), "default");
  const c = mk("1:/p[2]:1:0", tgt("Romans", 9, 1));
  const d = mk("1:/p[3]:1:0", tgt("Romans", 8, 1));
  const refs = [a, b, c, d];
  const cites = { "Romans 8:28": [a.id], "Romans 8:29": [b.id], "Romans 9:1": [c.id], "Romans 8:1": [d.id] };
  const overrides: Override[] = [
    { ref_id: d.id, label: "x", action: "remove", target: null },
    { ref_id: a.id, label: "x", action: "retarget", target: tgt("Romans", 8, 30, 31) },
  ];
  const books: BookCites[] = [{ bookId: "beale", cites, refs, overrides }, { bookId: "b2", cites: { "Romans 8:28": ["9:/q:1:0"] }, refs: [mk("9:/q:1:0", tgt("Romans", 8, 28))], overrides: [] }];

  it("matches citationsFor for every verse of the chapter (overrides applied)", () => {
    const m = buildChapterCites(books, "Romans", 8, 40);
    for (let v = 1; v <= 40; v++) {
      const key = `Romans 8:${v}`;
      expect((m.get(key) ?? []).map((x) => x.bookId + x.ref.id).sort()).toEqual(citationsFor(key, books).map((x) => x.bookId + x.ref.id).sort());
    }
    expect(m.get("Romans 8:30")?.length).toBe(1);
    expect(m.get("Romans 8:1")).toBeUndefined();
    expect(m.has("Romans 9:1")).toBe(false);
  });
});

describe("compareLines", () => {
  const vm = (label: string, text?: string): VerseMap => ({
    translation: label, label,
    books: text === undefined ? {} : { Matthew: { "17": { "21": { text, start: loc(1, "/p"), end: loc(1, "/p"), heading: null } } } },
  });
  it("one line per translation in order, 'not in' when absent", () => {
    const lines = compareLines("Matthew 17:21", { nasb: vm("NASB", "Howbeit"), esv: vm("ESV") }, [{ id: "nasb", label: "NASB 2020" }, { id: "esv", label: "ESV 2007" }, { id: "gone", label: "Gone" }]);
    expect(lines).toEqual([
      { id: "nasb", label: "NASB 2020", text: "Howbeit" },
      { id: "esv", label: "ESV 2007", text: null },
      { id: "gone", label: "Gone", text: null },
    ]);
  });
});

import { isFirstContentSection, verseOfSectionInfo } from "../src/core/studyRows";

describe("section decisions", () => {
  const text = "---\ntype: study-page\n---\n# Rev 1\n\n**1** a ^v1\n\n**2** b";
  const info = (lineStart: number, lineEnd = lineStart) => ({ text, lineStart, lineEnd });
  it("renders nothing without section info", () => {
    expect(verseOfSectionInfo(null, 3)).toBeNull();
    expect(isFirstContentSection(null)).toBe(false);
  });
  it("reads ^vN from the section's lines, falls back to the bold number only with info", () => {
    expect(verseOfSectionInfo(info(5), null)).toBe(1);
    expect(verseOfSectionInfo(info(7), 2)).toBe(2);
    expect(verseOfSectionInfo(info(7), null)).toBeNull();
  });
  it("first content section skips frontmatter and blanks", () => {
    expect(isFirstContentSection(info(3))).toBe(true);
    expect(isFirstContentSection(info(5))).toBe(false);
  });
});

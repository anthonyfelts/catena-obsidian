import { describe, expect, it } from "vitest";
import { regionStartLine, studyPageOf, verseLines } from "../src/core/liveRows";
import { REGION_END, REGION_START } from "../src/core/verify";

const fixture = [
  "---",
  "type: study-page",
  "book: Matthew",
  "chapter: 5",
  "text: NASB 2020",
  "---",
  "# Matthew 5",
  "",
  REGION_START,
  "### Heading",
  "",
  "**1** Now when Jesus saw the crowds. ^v1",
  "",
  "**2** And He opened His mouth. ^v2",
  REGION_END,
  "",
  "## Notes",
  "",
  "my note ^v99",
];

describe("studyPageOf", () => {
  it("reads book and chapter from the frontmatter", () => {
    expect(studyPageOf(fixture)).toEqual({ book: "Matthew", chapter: 5 });
  });

  it("accepts a quoted book name", () => {
    const lines = fixture.map((l) => (l === "book: Matthew" ? 'book: "1 John"' : l));
    expect(studyPageOf(lines)).toEqual({ book: "1 John", chapter: 5 });
  });

  it("returns null when type is not study-page", () => {
    const lines = fixture.map((l) => (l === "type: study-page" ? "type: book" : l));
    expect(studyPageOf(lines)).toBeNull();
  });

  it("returns null without frontmatter", () => {
    expect(studyPageOf(fixture.slice(6))).toBeNull();
  });

  it("returns null when chapter is not an integer", () => {
    const lines = fixture.map((l) => (l === "chapter: 5" ? "chapter: x" : l));
    expect(studyPageOf(lines)).toBeNull();
  });

  it("returns null when the frontmatter is never closed", () => {
    expect(studyPageOf(fixture.slice(0, 5))).toBeNull();
  });

  it("ignores a type line after the frontmatter block", () => {
    const lines = ["# Note", "type: study-page", "book: Matthew", "chapter: 5"];
    expect(studyPageOf(lines)).toBeNull();
  });
});

describe("verseLines", () => {
  it("returns the verse lines inside the generated region", () => {
    expect(verseLines(fixture)).toEqual([
      { line: 11, verse: 1 },
      { line: 13, verse: 2 },
    ]);
  });

  it("ignores verse markers outside the region", () => {
    expect(verseLines(fixture).some((v) => v.verse === 99)).toBe(false);
  });

  it("returns [] when the region end is missing", () => {
    const lines = fixture.filter((l) => l !== REGION_END);
    expect(verseLines(lines)).toEqual([]);
  });

  it("returns [] when there is no region", () => {
    expect(verseLines(fixture.filter((l) => l !== REGION_START && l !== REGION_END))).toEqual([]);
  });
});

describe("regionStartLine", () => {
  it("returns the index of the region start line", () => {
    expect(regionStartLine(fixture)).toBe(8);
  });

  it("returns null when there is no region start", () => {
    expect(regionStartLine(fixture.filter((l) => l !== REGION_START))).toBeNull();
  });
});

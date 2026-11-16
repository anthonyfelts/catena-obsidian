import { describe, expect, it } from "vitest";
import canonJson from "../src/generated/canon.json";
import { BOOKS, folder, noteName, resolveBook, studyPagePath } from "../src/core/canon";

describe("canon", () => {
  it("loads canon.json", () => {
    expect(canonJson.books).toHaveLength(66);
    expect(BOOKS).toHaveLength(66);
  });
  it("resolves books like Python resolve_book", () => {
    expect(resolveBook("Rev.")).toBe("Revelation");
    expect(resolveBook("1 Cor")).toBe("1 Corinthians");
    expect(resolveBook("I Cor.")).toBe("1 Corinthians");
    expect(resolveBook("  PSALM ")).toBe("Psalms");
    expect(resolveBook("Song of Songs")).toBe("Song of Solomon");
    expect(resolveBook("Wisdom")).toBeNull();
    expect(resolveBook("constructor")).toBeNull();
  });
  it("builds note names and paths", () => {
    expect(noteName("Psalms", 23)).toBe("Psalm 23");
    expect(noteName("Genesis", 1)).toBe("Genesis 1");
    expect(folder("Psalms")).toBe("Psalms");
    expect(studyPagePath("Psalms", 23)).toBe("Bible/Psalms/Psalm 23.md");
  });
});

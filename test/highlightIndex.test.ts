import { describe, expect, it } from "vitest";
import { HighlightIndex } from "../src/core/highlightIndex";

const fm = (bookId: string, verses: string[] = [], extra: Record<string, unknown> = {}) => ({
  type: "highlight", book: "[[Beale NIGTC]]", book_id: bookId,
  start: { spine: 1, href: "a.xhtml", path: "/p", text: 1, offset: 0 },
  end: { spine: 1, href: "a.xhtml", path: "/p", text: 1, offset: 4 },
  quote: "abcd", color: "yellow", origin: "obsidian", status: "ok", verses, ...extra,
});

describe("HighlightIndex", () => {
  it("indexes highlight frontmatter by book and verse; ignores other notes", () => {
    const ix = new HighlightIndex();
    ix.set("Highlights/Beale NIGTC/hl-1.md", fm("beale", ["[[Romans 8#^v28]]", "[[Daniel 2#^v28]]"]));
    ix.set("Highlights/Beale NIGTC/hl-2.md", fm("beale", ["[[Romans 8#^v28]]"]));
    ix.set("Highlights/NASB 2020/hl-3.md", fm("nasb2020", ["[[Romans 8#^v29]]"]));
    ix.set("Notes/random.md", { type: "note", book_id: "beale" });
    ix.set("Notes/none.md", undefined);
    expect(ix.forBook("beale").map((e) => e.h.id).sort()).toEqual(["hl-1", "hl-2"]);
    expect(ix.forBook("nasb2020").map((e) => e.path)).toEqual(["Highlights/NASB 2020/hl-3.md"]);
    expect(ix.forVerse("Romans 8:28").map((e) => e.h.id).sort()).toEqual(["hl-1", "hl-2"]);
    expect(ix.forVerse("Daniel 2:28").map((e) => e.h.id)).toEqual(["hl-1"]);
    expect(ix.forVerse("Romans 8:30")).toEqual([]);
    expect(ix.forBook("missing")).toEqual([]);
  });

  it("a changed note replaces its entry (moves between books / verses, or stops being a highlight)", () => {
    const ix = new HighlightIndex();
    const p = "Highlights/X/hl-1.md";
    ix.set(p, fm("a", ["[[Romans 8#^v28]]"]));
    expect(ix.set(p, fm("b", ["[[Romans 8#^v29]]"])).sort()).toEqual(["a", "b"]);
    expect(ix.forBook("a")).toEqual([]);
    expect(ix.forVerse("Romans 8:28")).toEqual([]);
    expect(ix.forVerse("Romans 8:29").map((e) => e.h.id)).toEqual(["hl-1"]);
    expect(ix.set(p, { type: "note" })).toEqual(["b"]);
    expect(ix.forBook("b")).toEqual([]);
  });

  it("delete and rename (the id follows the file name)", () => {
    const ix = new HighlightIndex();
    ix.set("Highlights/X/hl-1.md", fm("a", ["[[Romans 8#^v28]]"]));
    expect(ix.rename("Highlights/X/hl-1.md", "Highlights/Y/renamed.md")).toEqual(["a"]);
    expect(ix.forBook("a").map((e) => [e.path, e.h.id])).toEqual([["Highlights/Y/renamed.md", "renamed"]]);
    expect(ix.forVerse("Romans 8:28").map((e) => e.path)).toEqual(["Highlights/Y/renamed.md"]);
    expect(ix.delete("Highlights/Y/renamed.md")).toEqual(["a"]);
    expect(ix.forBook("a")).toEqual([]);
    expect(ix.forVerse("Romans 8:28")).toEqual([]);
    expect(ix.delete("nope.md")).toEqual([]);
    expect(ix.rename("nope.md", "x.md")).toEqual([]);
  });

  it("lists orphaned notes and notifies listeners with affected books", () => {
    const ix = new HighlightIndex();
    const seen: string[][] = [];
    const off = ix.onChange((b) => seen.push(b));
    ix.set("Highlights/X/hl-1.md", fm("a", [], { status: "orphaned" }));
    ix.put("Highlights/X/hl-2.md", ix.get("Highlights/X/hl-1.md")!);
    expect(ix.orphaned().map((e) => e.path).sort()).toEqual(["Highlights/X/hl-1.md", "Highlights/X/hl-2.md"]);
    expect(ix.get("Highlights/X/hl-2.md")!.id).toBe("hl-2");
    off();
    ix.delete("Highlights/X/hl-1.md");
    expect(seen).toEqual([["a"], ["a"]]);
  });
});

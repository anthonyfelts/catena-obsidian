import { describe, expect, it } from "vitest";
import { backlinksForVerse, LinkIndex, page, verseAtLine, refsInSpine, groupCitesByBook } from "../src/core/versePanel";

const L = (...links: string[]) => links.map((link) => ({ link }));

describe("page", () => {
  it("returns the first page and the remainder count", () => {
    const items = Array.from({ length: 1500 }, (_, i) => i);
    const p = page(items);
    expect(p.items).toHaveLength(20);
    expect(p.items[0]).toBe(0);
    expect(p.remaining).toBe(1480);
  });
  it("handles short lists, custom size and later pages", () => {
    expect(page([1, 2, 3])).toEqual({ items: [1, 2, 3], remaining: 0 });
    expect(page([1, 2, 3, 4, 5], 2, 1)).toEqual({ items: [3, 4], remaining: 1 });
    expect(page([], 20)).toEqual({ items: [], remaining: 0 });
  });
});

describe("groupCitesByBook + 1,500-citation verse", () => {
  it("groups in first-seen order and only the first page per group is rendered", () => {
    const cites = Array.from({ length: 1500 }, (_, i) => ({ bookId: i % 3 === 0 ? "a" : "b", ref: { label: String(i) } }));
    const groups = groupCitesByBook(cites);
    expect([...groups.keys()]).toEqual(["a", "b"]);
    const shown = [...groups.values()].map((g) => page(g).items.length);
    expect(shown).toEqual([20, 20]);
    expect([...groups.values()].reduce((n, g) => n + g.length, 0)).toBe(1500);
  });
});

describe("backlinksForVerse", () => {
  const caches = [
    { path: "a.md", links: L("Romans 8#^v28") },
    { path: "b.md", links: L("Romans 8#^v28|that verse") },
    { path: "c.md", links: L("Bible/Romans/Romans 8#^v28") },
    { path: "d.md", links: L("Romans 8#^v29", "Romans 9#^v28", "Romans 8", "Romans 8#^v280") },
    { path: "e.md", links: L("Romans 8.md#^v28") },
  ];
  it("matches plain, aliased and folder-qualified links", () => {
    expect(backlinksForVerse(caches, "Romans 8", 28)).toEqual(["a.md", "b.md", "c.md", "e.md"]);
  });
  it("does not match other verses, chapters or whole-note links", () => {
    expect(backlinksForVerse(caches, "Romans 8", 29)).toEqual(["d.md"]);
    expect(backlinksForVerse(caches, "Romans 9", 28)).toEqual(["d.md"]);
    expect(backlinksForVerse(caches, "Romans 8", 1)).toEqual([]);
  });
  it("lists each note once", () => {
    expect(backlinksForVerse([{ path: "x.md", links: L("Romans 8#^v28", "Romans 8#^v28|b") }], "Romans 8", 28)).toEqual(["x.md"]);
  });
});

describe("LinkIndex", () => {
  it("indexes, updates, renames and deletes; highlights are excluded", () => {
    const ix = new LinkIndex();
    let n = 0;
    ix.onChange(() => n++);
    ix.set("a.md", L("Romans 8#^v28"), false);
    ix.set("h.md", L("Romans 8#^v28"), true);
    expect(ix.forVerse("Romans 8", 28)).toEqual(["a.md"]);
    ix.set("a.md", L("Romans 8#^v29"), false);
    expect(ix.forVerse("Romans 8", 28)).toEqual([]);
    expect(ix.forVerse("Romans 8", 29)).toEqual(["a.md"]);
    ix.rename("a.md", "b.md");
    expect(ix.forVerse("Romans 8", 29)).toEqual(["b.md"]);
    ix.delete("b.md");
    expect(ix.forVerse("Romans 8", 29)).toEqual([]);
    expect(n).toBeGreaterThan(0);
  });
});

describe("verseAtLine", () => {
  const lines = ["---", "type: study-page", "---", "**1** In the beginning ^v1", "", "**2** And the earth ^v2", "", "### notes", ""];
  it("finds the block id on the cursor line or the nearest following verse line", () => {
    expect(verseAtLine(lines, 3)).toBe(1);
    expect(verseAtLine(lines, 4)).toBe(2);
    expect(verseAtLine(lines, 5)).toBe(2);
  });
  it("returns null when no verse follows", () => {
    expect(verseAtLine(lines, 7)).toBeNull();
    expect(verseAtLine([], 0)).toBeNull();
  });
});

describe("refsInSpine", () => {
  it("keeps refs of the spine item that pass the predicate", () => {
    const r = (spine: number, id: string) => ({ id, start: { spine } });
    const out = refsInSpine([r(1, "a"), r(2, "b"), r(1, "c")], 1, (x) => x.id !== "c");
    expect(out.map((x) => x.id)).toEqual(["a"]);
  });
});

describe("case-insensitive links and exact emits", () => {
  it("matches link case-insensitively", () => {
    expect(backlinksForVerse([{ path: "a.md", links: L("romans 8#^v28") }], "Romans 8", 28)).toEqual(["a.md"]);
    const ix = new LinkIndex();
    ix.set("a.md", L("ROMANS 8#^v28"), false);
    expect(ix.forVerse("Romans 8", 28)).toEqual(["a.md"]);
  });
  it("emits only on real change; unsubscribe works; excluded notes never appear", () => {
    const ix = new LinkIndex();
    let n = 0;
    const off = ix.onChange(() => n++);
    ix.set("a.md", L("Romans 8#^v28"), false); expect(n).toBe(1);
    ix.set("a.md", L("Romans 8#^v28|alias", "Romans 8#^v28", "Other"), false); expect(n).toBe(1); // same slots
    ix.set("n.md", L("Romans 8"), false); expect(n).toBe(1); // no verse links, never indexed
    ix.set("a.md", L("Romans 8#^v29"), false); expect(n).toBe(2);
    ix.set("sp.md", L("Romans 8#^v29"), true); expect(n).toBe(2); // study page / highlight
    expect(ix.forVerse("Romans 8", 29)).toEqual(["a.md"]);
    ix.delete("missing.md"); expect(n).toBe(2);
    ix.delete("a.md"); expect(n).toBe(3);
    off();
    ix.set("b.md", L("Romans 8#^v1"), false); expect(n).toBe(3);
  });
});

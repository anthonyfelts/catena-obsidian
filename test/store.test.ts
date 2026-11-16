import { describe, it, expect, vi } from "vitest";
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { Store, SafeWriter, ForbiddenWrite, parseFrontmatter, type VaultIO } from "../src/core/store";

const ROOT = join(__dirname, "fixtures/vault");

function memIO(extra: Record<string, string> = {}) {
  const files = new Map<string, string>();
  const walk = (d: string, rel: string) => {
    for (const n of readdirSync(d)) {
      const full = join(d, n), r = rel ? `${rel}/${n}` : n;
      statSync(full).isDirectory() ? walk(full, r) : files.set(r, readFileSync(full, "utf8"));
    }
  };
  walk(ROOT, "");
  for (const [k, v] of Object.entries(extra)) files.set(k, v);
  const io = {
    files,
    read: vi.fn(async (p: string) => { if (!files.has(p)) throw new Error("ENOENT " + p); return files.get(p)!; }),
    readBinary: vi.fn(async () => new ArrayBuffer(0)),
    exists: vi.fn(async (p: string) => files.has(p) || [...files.keys()].some((k) => k.startsWith(p + "/"))),
    list: vi.fn(async (d: string) => {
      const set = new Set<string>();
      for (const k of files.keys()) if (k.startsWith(d + "/")) set.add(d + "/" + k.slice(d.length + 1).split("/")[0]);
      return [...set];
    }),
    write: vi.fn(async (p: string, data: string) => { files.set(p, data); }),
    rename: vi.fn(async (a: string, b: string) => { files.set(b, files.get(a)!); files.delete(a); }),
    remove: vi.fn(async (p: string) => { files.delete(p); }),
  };
  return io;
}

describe("Store", () => {
  it("loads settings and translations, default first", async () => {
    const s = new Store(memIO());
    expect((await s.settings()).default_translation).toBe("nasb2020");
    expect(await s.translations()).toEqual([
      { id: "nasb2020", label: "NASB 2020" }, { id: "esv2007", label: "ESV 2007" }, { id: "nkjv", label: "NKJV" },
    ]);
  });
  it("reads a versemap once for repeated calls", async () => {
    const io = memIO();
    const s = new Store(io);
    await s.versemap("nasb2020");
    const v = await s.verse("nasb2020", "Revelation", 1, 5);
    expect(v?.text).toBe("synthetic verse");
    expect(await s.verse("nasb2020", "Revelation", 9, 9)).toBeNull();
    expect(io.read.mock.calls.filter((c) => c[0].endsWith("versemap.json"))).toHaveLength(1);
  });
  it("does not read refs/cites until requested, then caches", async () => {
    const io = memIO();
    const s = new Store(io);
    await s.settings(); await s.books(); await s.studyNotes();
    expect(io.read.mock.calls.some((c) => /refs\.json|cites\.json/.test(c[0]))).toBe(false);
    await s.refs("demo-book"); await s.refs("demo-book"); await s.cites("demo-book");
    const n = (re: RegExp) => io.read.mock.calls.filter((c) => re.test(c[0])).length;
    expect(n(/refs\.json/)).toBe(1);
    expect(n(/cites\.json/)).toBe(1);
  });
  it("lists books from frontmatter plus bibles", async () => {
    const b = await new Store(memIO({ "Books/Other.md": "---\ntype: note\n---\n" })).books();
    expect(b.find((x) => x.kind === "book")).toEqual({
      bookId: "demo-book", title: "Demo Book", author: "A. Writer",
      notePath: "Books/Demo.md", epubPath: "_system/epubs/demo-book.epub", kind: "book",
    });
    expect(b.filter((x) => x.kind === "bible").map((x) => [x.bookId, x.title, x.notePath, x.epubPath, x.translationId])).toContainEqual(
      ["nkjv", "NKJV", "", "_system/epubs/nkjv.epub", "nkjv"]);
    expect(b).toHaveLength(3);
  });
  it("overrides default to empty; studyNotes/xrefs merge across bibles", async () => {
    const s = new Store(memIO());
    expect(await s.overrides("demo-book")).toEqual({ overrides: [] });
    expect((await s.studyNotes())["Genesis 1:1"]).toHaveLength(1);
    expect((await s.xrefs())["Genesis 1:1"][0].label).toBe("Gen 1:1");
  });
  it("invalidate forces a re-read", async () => {
    const io = memIO();
    const s = new Store(io);
    await s.cites("demo-book");
    s.invalidate("_system/books/demo-book/cites.json");
    await s.cites("demo-book");
    expect(io.read.mock.calls.filter((c) => /cites\.json/.test(c[0]))).toHaveLength(2);
  });
  it("parses flat frontmatter", () => {
    expect(parseFrontmatter('---\ntype: book\ntitle: "A: B"\nauthor: \'O\'\'Neil\'\n---\nbody')).toEqual({
      type: "book", title: "A: B", author: "O'Neil" });
  });
});

describe("SafeWriter", () => {
  const OV = "_system/books/demo-book/overrides.json";
  it("rejects everything off the allow-list", async () => {
    const w = new SafeWriter(memIO());
    for (const p of ["_system/epubs/x.epub", "Bible/Romans/Romans 8.md", "Books/Demo.md", "_system/bibles/nkjv/versemap.json",
      "_system/books/demo-book/refs.json", "_system/books/a/b/overrides.json", "../x.json", "/etc/passwd",
      "_system/books/../epubs/overrides.json", "Highlights/x.json"]) {
      await expect(w.writeJson(p, {})).rejects.toBeInstanceOf(ForbiddenWrite);
    }
    await expect(w.createNote("Bible/Romans/Romans 8.md", "x")).rejects.toBeInstanceOf(ForbiddenWrite);
    await expect(w.createNote("Highlights/../Books/x.md", "x")).rejects.toBeInstanceOf(ForbiddenWrite);
  });
  it("writes overrides atomically, leaving no .tmp", async () => {
    const io = memIO({ [OV]: '{"overrides":[]}' });
    await new SafeWriter(io).writeJson(OV, { overrides: [{ ref_id: "r" }] });
    expect(JSON.parse(io.files.get(OV)!).overrides[0].ref_id).toBe("r");
    expect(io.files.has(OV + ".tmp")).toBe(false);
    expect(io.write.mock.calls[0][0]).toBe(OV + ".tmp");
  });
  it("createNote fails when the path exists", async () => {
    const io = memIO();
    const w = new SafeWriter(io);
    await w.createNote("Highlights/a.md", "hi");
    await expect(w.createNote("Highlights/a.md", "again")).rejects.toBeInstanceOf(ForbiddenWrite);
    expect(io.files.get("Highlights/a.md")).toBe("hi");
  });
  it("updateHighlight preserves the ## Notes tail byte-identically", async () => {
    const io = memIO({ "Highlights/h.md": "---\na: 1\n---\nquote\n\n## Notes\nmine  \n\n- x\n" });
    const w = new SafeWriter(io);
    await w.updateHighlight("Highlights/h.md", (t) => t.replace("a: 1", "a: 2").replace("quote", "quote\n\n## Kindle note\nk"));
    expect(io.files.get("Highlights/h.md")).toContain("a: 2");
    await expect(w.updateHighlight("Highlights/h.md", (t) => t.replace("mine", "yours"))).rejects.toBeInstanceOf(ForbiddenWrite);
    await expect(w.updateHighlight("Highlights/h.md", (t) => t.replace("## Notes", "## Other"))).rejects.toBeInstanceOf(ForbiddenWrite);
    expect(io.files.get("Highlights/h.md")).toContain("mine  \n\n- x\n");
  });
  it("creates All highlights.base only if absent", async () => {
    const io = memIO();
    const w = new SafeWriter(io);
    expect(await w.createHighlightsBase("v1")).toBe(true);
    expect(await w.createHighlightsBase("v2")).toBe(false);
    expect(io.files.get("Highlights/All highlights.base")).toBe("v1");
  });
});

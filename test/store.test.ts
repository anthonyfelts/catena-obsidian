import { describe, it, expect, vi } from "vitest";
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { Store, SafeWriter, ForbiddenWrite, HighlightNoteMoved, parseFrontmatter, storeWriteHook, type VaultIO } from "../src/core/store";
import { FM_RE, KINDLE_RE, NOTES_RE } from "../src/core/noteStructure";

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
    trash: vi.fn(async (p: string) => { files.delete(p); }),
    dirs: new Set<string>(),
    mkdir: vi.fn(async (d: string) => { io.dirs.add(d); }),
    process: vi.fn(async (p: string, fn: (o: string) => string) => {
      const next = fn(files.get(p)!); files.set(p, next); return next;
    }),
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
      bookId: "demo-book", title: "Demo Book", name: "Demo", author: "A. Writer",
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
  const upd = async (text: string, fn: (t: string) => string) => {
    const io = memIO({ "Highlights/h.md": text });
    const p = new SafeWriter(io).updateHighlight("Highlights/h.md", fn);
    return { io, p };
  };
  const NOTE = "---\na: 1\n---\nquote\n\n## Kindle note\nold\n\n## Notes\nmine\n";
  it("allows frontmatter-only and Kindle-body-only changes", async () => {
    let r = await upd(NOTE, (t) => t.replace("a: 1", "a: 2")); await r.p;
    expect(r.io.files.get("Highlights/h.md")).toContain("a: 2");
    r = await upd(NOTE, (t) => t.replace("old", "new")); await r.p;
    expect(r.io.files.get("Highlights/h.md")).toContain("new");
  });
  it("allows inserting Kindle heading before ## Notes, or at end when none", async () => {
    await (await upd("quote\n\n## Notes\nmine\n", (t) => t.replace("## Notes", "## Kindle note\nk\n\n## Notes"))).p;
    await (await upd("quote\n", (t) => t + "## Kindle note\nk")).p;
  });
  it("rejects owner-text edits, even without a ## Notes heading", async () => {
    await expect((await upd(NOTE, (t) => t.replace("mine", "yours"))).p).rejects.toBeInstanceOf(ForbiddenWrite);
    await expect((await upd("quote\n## My thoughts\nmine\n", (t) => t.replace("mine", "x"))).p).rejects.toBeInstanceOf(ForbiddenWrite);
    await expect((await upd("quote\n", (t) => t.replace("quote", "q"))).p).rejects.toBeInstanceOf(ForbiddenWrite);
    await expect((await upd("a\n## Notes\nx\n## Notes\ny\n", (t) => t.replace("y", "z"))).p).rejects.toBeInstanceOf(ForbiddenWrite);
    await expect((await upd(NOTE, (t) => t.replace("## Notes", "## Other"))).p).rejects.toBeInstanceOf(ForbiddenWrite);
  });
  it("rejects a heading added earlier in the note", async () => {
    await expect((await upd("quote\n\n## Notes\nmine\n", (t) => "## Kindle note\nk\n" + t)).p).rejects.toBeInstanceOf(ForbiddenWrite);
    await expect((await upd(NOTE, (t) => t.replace("old", "old\n## Extra\nz"))).p).rejects.toBeInstanceOf(ForbiddenWrite);
  });
  it("runs the guard inside io.process and leaves file untouched on violation", async () => {
    const r = await upd(NOTE, (t) => t.replace("mine", "yours"));
    await expect(r.p).rejects.toBeInstanceOf(ForbiddenWrite);
    expect(r.io.process).toHaveBeenCalledTimes(1);
    expect(r.io.files.get("Highlights/h.md")).toBe(NOTE);
  });
  it("createNote and createHighlightsBase create parent folders", async () => {
    const io = memIO();
    const w = new SafeWriter(io);
    await w.createNote("Highlights/Sub/n.md", "x");
    await w.createHighlightsBase("b");
    expect(io.mkdir).toHaveBeenCalledWith("Highlights/Sub");
    expect(io.mkdir).toHaveBeenCalledWith("Highlights");
  });
  it("creates All highlights.base only if absent", async () => {
    const io = memIO();
    const w = new SafeWriter(io);
    expect(await w.createHighlightsBase("v1")).toBe(true);
    expect(await w.createHighlightsBase("v2")).toBe(false);
    expect(io.files.get("Highlights/All highlights.base")).toBe("v1");
  });
});

describe("final review fixes", () => {
  it("updateHighlight on a note moved outside Highlights/ reports it plainly", async () => {
    const io = memIO({ "Notes/moved.md": "---\na: 1\n---\nq\n\n## Notes\n" });
    const p = new SafeWriter(io).updateHighlight("Notes/moved.md", (t) => t.replace("a: 1", "a: 2"));
    await expect(p).rejects.toBeInstanceOf(HighlightNoteMoved);
    await expect(p).rejects.toBeInstanceOf(ForbiddenWrite);
    await expect(p).rejects.toThrow("Highlight note moved outside Highlights/ — not updated: Notes/moved.md");
    expect(io.files.get("Notes/moved.md")).toContain("a: 1");
  });
  it("store invalidation hook ignores Highlights/ writes, invalidates _system/** writes", () => {
    const store = { invalidate: vi.fn() };
    const hook = storeWriteHook(store);
    hook("Highlights/Synth/a.md");
    hook("Highlights/All highlights.base");
    expect(store.invalidate).not.toHaveBeenCalled();
    hook("_system/books/b/overrides.json");
    expect(store.invalidate).toHaveBeenCalledWith("_system/books/b/overrides.json");
  });
  it("note-structure regexes come from one module", () => {
    expect(FM_RE.exec("---\r\na: 1\r\n---\r\nbody")?.[0]).toBe("---\r\na: 1\r\n---\r\n");
    expect(KINDLE_RE.test("x\n## Kindle note \ny")).toBe(true);
    expect(NOTES_RE.test("x\n## Notes\ny")).toBe(true);
  });
});

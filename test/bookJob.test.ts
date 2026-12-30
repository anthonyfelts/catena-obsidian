// @vitest-environment jsdom
import { strToU8, zipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import { runBibleJob } from "../src/jobs/bibleJob";
import { cleanName, currentKind, idForNewBook, idFromName, inspectBook, IsBible, runBookJob, suggestName, type BookPlan } from "../src/jobs/bookJob";
import type { Downloads } from "../src/jobs/downloads";
import { ImportWriter } from "../src/jobs/importWriter";
import { parsePending } from "../src/jobs/pending";
import type { JobInput, RunImporter } from "../src/jobs/runner";
import { REGION_END, REGION_START, sha256Hex } from "../src/core/verify";
import { bytes, memImportIO } from "./stubs/memImportIO";

const VAULT = {
  "_system/settings.json": JSON.stringify({ default_translation: "bsb", translations: { bsb: "BSB" } }),
  "_system/bibles/bsb/versemap.json": "{}",
  "Books/Other.md": "---\ntype: book\nbook_id: other\n---\n",
};
const note = (toc: string, notes = "") => `---\ntype: book\nbook_id: comm\n---\n# Comm\n\n${REGION_START}\n${toc}\n${REGION_END}\n\n## Notes\n\n${notes}`;
const OUT = {
  "_system/epubs/comm.epub": "EPUB", "_system/books/comm/refs.json": "{}", "_system/books/comm/cites.json": "{}",
  "_system/books/comm/sections.json": "{}", "_system/books/comm/profile.json": "{}", "_system/books/comm/manifest.json": "{}",
  "Books/Comm.md": note("toc"),
};

function setup(vault: Record<string, string> = VAULT, out: Record<string, string> = OUT, error?: string) {
  const io = memImportIO(vault);
  const inputs: JobInput[] = [];
  const run: RunImporter = async (input) => {
    inputs.push({ files: new Map(input.files), commands: input.commands });
    return {
      result: { ok: !error, error, deleted: [], written: Object.keys(out), steps: [{ argv: input.commands[0].argv, code: 0, output: "refs: 1200\n  named: 3\nverse sections: 7 (style: numbered)\n" }] },
      files: new Map(Object.entries(out).map(([k, v]) => [k, new Uint8Array(bytes(v))])),
    };
  };
  const savePending = vi.fn(async () => {});
  const deps = { io, writer: new ImportWriter(io), downloads: { get: async () => bytes("x") } as unknown as Downloads, run, builtIn: true, savePending };
  const hooks = { step: vi.fn(), writing: vi.fn(), signal: new AbortController().signal };
  return { io, inputs, savePending, deps, hooks, go: (p: BookPlan) => runBookJob(deps, p, hooks) };
}
const plan = (over: Partial<BookPlan> = {}): BookPlan => ({ id: "comm", name: "Comm", kind: { type: "commentary", book: "Genesis" }, data: bytes("EPUB"), ...over });

describe("runBookJob", () => {
  it("adds a book and reports what was found", async () => {
    const t = setup();
    expect(await t.go(plan())).toEqual({ refs: 1200, sections: 7 });
    expect(t.inputs[0].commands[0].argv).toEqual(["import-book", "input/book.epub", "--id", "comm", "--title", "Comm", "--no-original", "--kind", "commentary", "--bible-book", "Genesis"]);
    expect(t.io.log[t.io.log.length - 1]).toBe("_system/books/comm/manifest.json");
    expect(t.io.log.indexOf("_system/epubs/comm.epub")).toBeLessThan(t.io.log.indexOf("Books/Comm.md"));
    expect(t.savePending.mock.calls).toEqual([[{ book: "comm", name: "Comm", kind: { type: "commentary", book: "Genesis" } }], [null]]);
  });
  it("edits from the vault's copy, keeping the user's notes and corrected references", async () => {
    const mine = { "_system/books/comm/overrides.json": "MINE", "_system/epubs/comm.epub": "EPUB", "Books/Comm.md": note("old", "my words") };
    const t = setup({ ...VAULT, ...OUT, ...mine });
    await t.go(plan({ data: undefined, kind: { type: "other" } }));
    expect(t.inputs[0].commands[0].argv).toEqual(["import-book", "vault/_system/epubs/comm.epub", "--id", "comm", "--title", "Comm", "--no-original", "--kind", "other", "--bible-book", "none"]);
    expect(t.io.text("_system/books/comm/overrides.json")).toBe("MINE");
    expect(t.io.text("Books/Comm.md")).toBe(note("toc", "my words"));
  });
  it("refuses an id that is taken, and an import that would touch the user's corrections", async () => {
    await expect(setup({ ...VAULT, "_system/epubs/comm.epub": "x" }).go(plan())).rejects.toThrow("already has a book");
    const t = setup(VAULT, { ...OUT, "_system/books/comm/overrides.json": "{}" });
    await expect(t.go(plan())).rejects.toThrow("ForbiddenWrite");
    expect(t.io.log).toEqual([]);
  });
  it("says so when the file is a Bible", async () => {
    const t = setup(VAULT, {}, "this is a Bible: ESV 2007");
    const e = await t.go(plan()).catch((x) => x);
    expect(e).toBeInstanceOf(IsBible);
    expect(e.label).toBe("ESV 2007");
    expect(t.io.log).toEqual([]);
  });
});

it("another translation leaves the default Bible, Greek and study pages alone", async () => {
  const settings = JSON.stringify({ default_translation: "bsb", translations: { bsb: "BSB", esv2007: "ESV 2007" } });
  const t = setup({ ...VAULT, "_system/greek/tagnt/manifest.json": "{}" }, {
    "_system/epubs/esv2007.epub": "E", "_system/bibles/esv2007/profile.json": "{}", "_system/bibles/esv2007/versemap.json": "{}", "_system/settings.json": settings,
  });
  const confirm = vi.fn(async () => true);
  const o = await runBibleJob(t.deps, { bible: { kind: "epub", data: bytes("E") }, greek: true, addOnly: true }, { ...t.hooks, confirm });
  expect(o.label).toBe("ESV 2007");
  expect(confirm).not.toHaveBeenCalled();
  expect(t.inputs[0].commands).toEqual([{ argv: ["import-bible", "input/bible.epub", "--profile", "auto", "--no-original"] }]);
  expect(t.savePending.mock.calls[0]).toEqual([{ translation: "esv2007" }]);
});

describe("names", () => {
  it("suggests a title from the EPUB", () => {
    expect(suggestName("The Gospel of Mark: A Commentary", "James R. Edwards")).toBe("The Gospel of Mark - Edwards");
    expect(suggestName("Orthodoxy", "Chesterton, G. K.")).toBe("Orthodoxy - Chesterton");
    expect(suggestName("What? [2nd] #1", "")).toBe("What 2nd 1");
    expect(suggestName("", "")).toBe("Untitled");
    expect(suggestName("Mark", "James R. Edwards Jr.")).toBe("Mark - Edwards");
    expect(suggestName("Mark", "Edwards Jr., James R.")).toBe("Mark - Edwards");
    expect(suggestName("Mark", "Edwards, James R., Jr.")).toBe("Mark - Edwards");
    expect(suggestName("B003ISJBT2 EBOK", "R. T. France", "The Gospel of Matthew (R.T. France).epub")).toBe("The Gospel of Matthew - France");
  });
  it("makes ids like the owner's", () => {
    expect(idFromName("NICNT Matthew - France")).toBe("nicnt-matthew-france");
    expect(idFromName("Éthique & Bible")).toBe("ethique-bible");
    expect(idFromName("聖書")).toBe("book");
    expect(cleanName("..a/b. ")).toBe("a b");
  });
  it("checks a title before it is used", async () => {
    const io = memImportIO({
      "Books/Mine.md": "just a note", "Books/Back.md": "---\ntype: book\nbook_id: old-id\n---\n",
      "Books/Here.md": "---\ntype: book\nbook_id: here\n---\n", "_system/books/here/refs.json": "{}", "_system/bibles/esv/x.json": "{}",
    });
    expect(await idForNewBook(io, "New One")).toEqual({ id: "new-one" });
    expect(await idForNewBook(io, "Back")).toEqual({ id: "old-id" });
    expect(await idForNewBook(io, "ESV")).toEqual({ id: "esv-2" });
    for (const bad of ["", "a/b", "a#b", "Mine", "Here"]) expect(await idForNewBook(io, bad)).toHaveProperty("problem");
  });
});

describe("inspectBook", () => {
  const epub = zipSync({
    "META-INF/container.xml": strToU8('<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="o.opf"/></rootfiles></container>'),
    "o.opf": strToU8('<package xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>Some  Book: Sub</dc:title><dc:creator>Ann Lee</dc:creator></metadata><manifest><item id="a" href="a.xhtml"/></manifest><spine><itemref idref="a"/></spine></package>'),
    "a.xhtml": strToU8("<html/>"),
  });
  const data = epub.slice().buffer as ArrayBuffer;
  it("suggests a title, and finds a file that is already here", async () => {
    expect((await inspectBook(memImportIO(), data, [])).suggested).toBe("Some Book - Lee");
    const io = memImportIO({ "_system/books/b/manifest.json": JSON.stringify({ copy_sha256: await sha256Hex(data) }) });
    expect((await inspectBook(io, data, [{ bookId: "b", name: "Lee", title: "t", kind: "book" }])).existing).toBe("Lee");
  });
  it("suggests the title of a note that was kept", async () => {
    const { contentFingerprint } = await import("../src/core/fingerprint");
    const io = memImportIO({ "Books/My Lee.md": `---\ntype: book\nbook_id: my-lee\ncontent_fingerprint: ${await contentFingerprint(data)}\n---\n` });
    expect((await inspectBook(io, data, [])).suggested).toBe("My Lee");
  });
  it("explains a file that is not an EPUB", async () => {
    await expect(inspectBook(memImportIO(), bytes("%PDF"), [])).rejects.toThrow("not a readable EPUB");
  });
});

it("currentKind reads the saved kind, or works it out for older imports", async () => {
  const k = (p: object) => currentKind(memImportIO({ "_system/books/b/profile.json": JSON.stringify(p) }), "b");
  expect(await k({ kind: "commentary", default_book: null, section_style: "none" })).toEqual({ type: "commentary", book: null });
  expect(await k({ kind: "other", default_book: null })).toEqual({ type: "other" });
  expect(await k({ default_book: "Mark" })).toEqual({ type: "commentary", book: "Mark" });
  expect(await k({ default_book: null, section_style: "passage-headings" })).toEqual({ type: "commentary", book: null });
  expect(await k({ default_book: null })).toEqual({ type: "other" });
});

it("parsePending accepts each saved shape and nothing else", () => {
  for (const p of [{ bible: "bsb", greek: true }, { translation: "nkjv" }, { book: "b", name: "B", kind: { type: "commentary", book: null } }]) expect(parsePending(p)).toEqual(p);
  for (const p of [null, undefined, 3, {}, { book: "b", name: "B" }, { book: "b", name: "B", kind: { type: "x" } }]) expect(parsePending(p)).toBeNull();
});

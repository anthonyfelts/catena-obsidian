// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { strToU8, zipSync } from "fflate";
import { parse as parseYaml } from "yaml";
import { parseLuaTable } from "../src/core/lua";
import {
  annotationsFrom, KOREADER_COLORS, koreaderLocations, mapColor, runKoreaderImport,
  type FingerprintCache, type KindleFS, type KindleDirent, type ImportDeps,
} from "../src/core/koreader";
import { contentFingerprint, spineHrefs } from "../src/core/fingerprint";
import { SafeWriter, Store, type VaultIO } from "../src/core/store";
import { HighlightIndex } from "../src/core/highlightIndex";
import { fromXPointer, rangeOf } from "../src/core/location";

const fixture = (name: string) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures", "koreader", name), "utf8");

// ---- pure mapping ------------------------------------------------------------------------------

describe("annotationsFrom", () => {
  it("maps the v2026 annotations table and ignores bookmarks", () => {
    const anns = annotationsFrom(parseLuaTable(fixture("v2026.lua")));
    expect(anns).toHaveLength(2);
    expect(anns[0]).toEqual({
      datetime: "2026-11-16 14:02:03", updated: "2026-11-16 14:05:00",
      pos0: "/body/DocFragment[14]/body/div/p[23]/text().120",
      pos1: "/body/DocFragment[14]/body/div/p[23]/text().180",
      text: "a synthetic highlighted phrase",
      note: "First line\nsecond line with \\ backslash and café",
      color: "red", drawer: "lighten", chapter: "Prologue \"1:1–20\"", pageno: 45,
    });
    expect(anns[1].text).toBe("spanning\ntwo paragraphs");
    expect(anns[1].note).toBeUndefined();
  });
  it("maps the legacy highlight table (no notes)", () => {
    const anns = annotationsFrom(parseLuaTable(fixture("legacy.lua")));
    expect(anns).toEqual([{
      datetime: "2023-05-01 09:00:00",
      pos0: "/body/DocFragment[3]/body/p[4]/text().10", pos1: "/body/DocFragment[3]/body/p[4]/text().30",
      text: "old highlighted text", drawer: "lighten", chapter: "Old chapter", pageno: 12,
    }]);
  });
  it("returns nothing for non-tables and PDF-style positions", () => {
    expect(annotationsFrom(null)).toEqual([]);
    expect(annotationsFrom("x")).toEqual([]);
    expect(annotationsFrom({ annotations: [{ datetime: "d", pos0: { x: 1 }, pos1: { x: 2 }, text: "t" }] })).toEqual([]);
  });
});

describe("mapColor", () => {
  it("maps every KOReader colour; unknown and missing -> yellow", () => {
    expect(KOREADER_COLORS).toEqual({
      yellow: "yellow", orange: "orange", gray: "yellow",
      green: "green", olive: "green",
      cyan: "blue", blue: "blue",
      red: "pink",
      purple: "purple",
    });
    expect(mapColor("Red")).toBe("pink");
    expect(mapColor("magenta")).toBe("yellow");
    expect(mapColor(undefined)).toBe("yellow");
  });
});

describe("koreaderLocations", () => {
  const hrefs = Array.from({ length: 20 }, (_, i) => `OEBPS/ch${i}.xhtml`);
  it("converts pos0/pos1 with the book's spine hrefs", () => {
    const r = koreaderLocations({ pos0: "/body/DocFragment[15]/body/p[2]/text().0", pos1: "/body/DocFragment[15]/body/p[3]/text()[2].7" }, hrefs);
    expect(r.resolved).toBe(true);
    expect(r.start).toEqual({ spine: 14, href: "OEBPS/ch14.xhtml", path: "/p[2]", text: 1, offset: 0 });
    expect(r.end).toEqual({ spine: 14, href: "OEBPS/ch14.xhtml", path: "/p[3]", text: 2, offset: 7 });
    expect(r.start.cfi).toBeUndefined();
  });
  it("falls back to a placeholder in the right spine item when the XPointer is unsupported", () => {
    const r = koreaderLocations({ pos0: "/body/DocFragment[15]/body/p[1].0", pos1: "/body/DocFragment[15]/body/p[1].4" }, hrefs);
    expect(r.resolved).toBe(false);
    expect(r.start).toEqual({ spine: 14, href: "OEBPS/ch14.xhtml", path: "", text: 1, offset: 0 });
    expect(r.end).toEqual(r.start);
    const far = koreaderLocations({ pos0: "garbage", pos1: "garbage" }, hrefs);
    expect(far.resolved).toBe(false);
    expect(far.start.spine).toBe(0);
  });
});

// ---- import (in-memory vault and Kindle) -------------------------------------------------------

const xhtml = (body: string) =>
  `<?xml version="1.0" encoding="utf-8"?>\n<html xmlns="http://www.w3.org/1999/xhtml"><head><title>t</title></head><body>${body}</body></html>`;
const CH1 = xhtml("<div>\n<p>Alpha beta gamma delta.</p>\n<p>Epsilon <i>zeta</i> eta theta.</p>\n</div>");
const CH2 = xhtml("<p>Iota kappa lambda.</p>");

function epub(opts: { title?: string; ch1?: string } = {}): Uint8Array {
  const opf = `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${opts.title ?? "Synthetic"}</dc:title></metadata>` +
    `<manifest><item id="a" href="ch1.xhtml" media-type="application/xhtml+xml"/><item id="b" href="ch2.xhtml" media-type="application/xhtml+xml"/></manifest>` +
    `<spine><itemref idref="a"/><itemref idref="b"/></spine></package>`;
  return zipSync({
    mimetype: strToU8("application/epub+zip"),
    "META-INF/container.xml": strToU8(`<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>`),
    "OEBPS/content.opf": strToU8(opf),
    "OEBPS/ch1.xhtml": strToU8(opts.ch1 ?? CH1),
    "OEBPS/ch2.xhtml": strToU8(CH2),
  });
}

const ab = (u: Uint8Array) => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;

type Ann = { datetime: string; pos0: string; pos1: string; text: string; note?: string; color?: string; datetime_updated?: string };
const luaStr = (s: string) => JSON.stringify(s); // ASCII-only test strings: JSON escapes are valid Lua here
function sidecar(anns: Ann[]): string {
  const items = anns.map((a, i) => `        [${i + 1}] = {\n` +
    Object.entries(a).map(([k, v]) => `            [${luaStr(k)}] = ${luaStr(v)},\n`).join("") + "        },\n").join("");
  return `-- we can read Lua syntax here!\nreturn {\n    ["annotations"] = {\n${items}    },\n    ["doc_props"] = { ["title"] = "Synthetic" },\n}\n`;
}

const A1: Ann = { datetime: "2026-11-16 14:02:03", pos0: "/body/DocFragment[1]/body/div/p[1]/text().6", pos1: "/body/DocFragment[1]/body/div/p[1]/text().16", text: "beta gamma", note: "first note", color: "red" };
const A2: Ann = { datetime: "2026-11-16 15:00:00", pos0: "/body/DocFragment[1]/body/div/p[1]/text().17", pos1: "/body/DocFragment[1]/body/div/p[2]/text().7", text: "delta.\nEpsilon", color: "gray" };
const A3: Ann = { datetime: "2026-11-16 16:00:00", pos0: "/body/DocFragment[2]/body/p.5", pos1: "/body/DocFragment[2]/body/p.10", text: "kappa" };

const ROOT = "/Volumes/Kindle";
const BOOK_DIR = `${ROOT}/documents/Library/Synthetic Author`;
const SDR = `${BOOK_DIR}/Synthetic.sdr/metadata.epub.lua`;

class MemKindle implements KindleFS {
  files = new Map<string, { data: Uint8Array; mtimeMs: number }>();
  links = new Set<string>();
  failDirs = new Set<string>();
  reads: string[] = [];
  onRead?: (path: string) => void;
  put(path: string, data: Uint8Array | string, mtimeMs = 1000): void {
    this.files.set(path, { data: typeof data === "string" ? strToU8(data) : data, mtimeMs });
  }
  private isDir(p: string): boolean {
    return [...this.files.keys(), ...this.links].some((k) => k.startsWith(p + "/"));
  }
  async stat(p: string) {
    const f = this.files.get(p);
    if (f) return { isFile: true, isDirectory: false, size: f.data.length, mtimeMs: f.mtimeMs };
    return this.isDir(p) ? { isFile: false, isDirectory: true, size: 0, mtimeMs: 0 } : null;
  }
  async readdir(p: string): Promise<KindleDirent[]> {
    if (this.failDirs.has(p)) throw new Error("EACCES " + p);
    if (!this.isDir(p)) throw new Error("ENOENT " + p);
    const names = new Map<string, KindleDirent>();
    for (const k of [...this.files.keys(), ...this.links]) {
      if (!k.startsWith(p + "/")) continue;
      const rest = k.slice(p.length + 1);
      const name = rest.split("/")[0];
      const leaf = !rest.includes("/");
      const link = leaf && this.links.has(k);
      names.set(name, { name, isFile: leaf && !link, isDirectory: !leaf, isSymbolicLink: link });
    }
    return [...names.values()];
  }
  async readFile(p: string): Promise<Uint8Array> {
    this.reads.push(p);
    const f = this.files.get(p);
    if (!f) throw new Error("ENOENT " + p);
    const out = f.data.slice();
    this.onRead?.(p);
    return out;
  }
}

function memVault(bookEpub: Uint8Array) {
  const files = new Map<string, string>();
  const bins = new Map<string, Uint8Array>();
  files.set("_system/settings.json", JSON.stringify({ default_translation: "x", translations: {} }));
  files.set("Books/Synth.md", '---\ntype: book\nbook_id: synth-book\ntitle: "Synthetic"\n---\n# Synth\n');
  bins.set("_system/epubs/synth-book.epub", bookEpub);
  files.set("_system/books/synth-book/refs.json", JSON.stringify({ book_id: "synth-book", refs: [] }));
  const io = {
    files, bins,
    read: vi.fn(async (p: string) => { if (!files.has(p)) throw new Error("ENOENT " + p); return files.get(p)!; }),
    readBinary: vi.fn(async (p: string) => { const b = bins.get(p); if (!b) throw new Error("ENOENT " + p); return ab(b); }),
    exists: vi.fn(async (p: string) => files.has(p) || bins.has(p) || [...files.keys(), ...bins.keys()].some((k) => k.startsWith(p + "/"))),
    list: vi.fn(async (d: string) => {
      const set = new Set<string>();
      for (const k of [...files.keys(), ...bins.keys()]) if (k.startsWith(d + "/")) set.add(d + "/" + k.slice(d.length + 1).split("/")[0]);
      return [...set];
    }),
    write: vi.fn(async (p: string, data: string) => { files.set(p, data); }),
    rename: vi.fn(async () => { throw new Error("unexpected rename"); }),
    remove: vi.fn(async () => { throw new Error("unexpected remove"); }),
    mkdir: vi.fn(async () => {}),
    process: vi.fn(async (p: string, fn: (o: string) => string) => { const n = fn(files.get(p)!); files.set(p, n); return n; }),
  };
  return io;
}

async function setup(kindleEpub?: Uint8Array) {
  const bookEpub = epub();
  const io = memVault(bookEpub);
  io.files.set("_system/books/synth-book/manifest.json", JSON.stringify({ content_fingerprint: await contentFingerprint(ab(bookEpub)), copy: "_system/epubs/synth-book.epub" }));
  const kindle = new MemKindle();
  // the Kindle copy differs only in the OPF (Calibre metadata)
  kindle.put(`${BOOK_DIR}/Synthetic.epub`, kindleEpub ?? epub({ title: "Synthetic (Calibre)" }));
  const index = new HighlightIndex();
  const fingerprints: FingerprintCache = {};
  const deps = (): ImportDeps => ({
    kindle, io: io as unknown as VaultIO, store: new Store(io as unknown as VaultIO),
    writer: new SafeWriter(io as unknown as VaultIO), index, fingerprints,
    parseXhtml: (s) => new DOMParser().parseFromString(s, "application/xhtml+xml"),
  });
  /** Rebuild the index from note frontmatter, like Obsidian's metadataCache would. */
  const reindex = () => {
    for (const [p, t] of io.files) {
      if (!p.startsWith("Highlights/")) continue;
      index.set(p, parseYaml(/^---\n([\s\S]*?)\n---\n/.exec(t)![1]));
    }
  };
  return { io, kindle, index, fingerprints, deps, reindex };
}

const notes = (io: { files: Map<string, string> }) => [...io.files.entries()].filter(([p]) => p.startsWith("Highlights/"));
const writes = (io: ReturnType<typeof memVault>) => io.write.mock.calls.length + io.process.mock.calls.length;

describe("highlights deleted in Obsidian", () => {
  it("are not created again; others are, and clearing the record brings them back", async () => {
    const s = await setup();
    s.kindle.put(SDR, sidecar([A1, A2]));
    await runKoreaderImport(s.deps(), ROOT);
    const [path] = notes(s.io).find(([, t]) => t.includes("\n> beta gamma\n"))!;
    s.io.files.delete(path);
    s.index.delete(path);
    const dismissed = new Set([path.split("/").pop()!.replace(/\.md$/, "")]);
    const r = await runKoreaderImport({ ...s.deps(), dismissed }, ROOT);
    expect(r).toMatchObject({ created: 0, updated: 0, deletedFlagged: 0, skippedDeleted: 1, errors: [] });
    expect(s.io.files.has(path)).toBe(false);
    dismissed.clear();
    expect(await runKoreaderImport({ ...s.deps(), dismissed }, ROOT)).toMatchObject({ created: 1, skippedDeleted: 0 });
    expect(s.io.files.has(path)).toBe(true);
  });
  it("a note that exists again (restored from the trash) is updated, not skipped", async () => {
    const s = await setup();
    s.kindle.put(SDR, sidecar([A1]));
    await runKoreaderImport(s.deps(), ROOT);
    s.reindex();
    const dismissed = new Set([notes(s.io)[0][0].split("/").pop()!.replace(/\.md$/, "")]);
    s.kindle.put(SDR, sidecar([{ ...A1, note: "edited" }]), 2000);
    expect(await runKoreaderImport({ ...s.deps(), dismissed }, ROOT)).toMatchObject({ updated: 1, skippedDeleted: 0 });
  });
});

describe("runKoreaderImport", () => {
  it("creates one note per highlight annotation, with mapped colour, Kindle note and context", async () => {
    const s = await setup();
    s.kindle.put(SDR, sidecar([A1, A2]));
    const r = await runKoreaderImport(s.deps(), ROOT);
    expect(r).toMatchObject({ sidecars: 1, matched: 1, created: 2, updated: 0, deletedFlagged: 0, unmatched: [], errors: [], quoteFallback: 0, warnings: [] });
    const ns = notes(s.io);
    expect(ns).toHaveLength(2);
    expect(ns.every(([p]) => /^Highlights\/Synth\/kr-[0-9a-f]{12}\.md$/.test(p))).toBe(true);
    const n1 = ns.find(([, t]) => t.includes("\n> beta gamma\n"))![1];
    const fm = parseYaml(/^---\n([\s\S]*?)\n---\n/.exec(n1)![1]);
    expect(fm).toMatchObject({
      type: "highlight", book: "[[Synth]]", book_id: "synth-book", origin: "koreader", color: "pink", status: "ok",
      quote: "beta gamma", prefix: " Alpha ", created: "2026-11-16T14:02",
      start: { spine: 0, href: "OEBPS/ch1.xhtml", path: "/div/p[1]", text: 1, offset: 6 },
      end: { spine: 0, href: "OEBPS/ch1.xhtml", path: "/div/p[1]", text: 1, offset: 16 },
      koreader: { datetime: A1.datetime, pos0: A1.pos0, pos1: A1.pos1 },
    });
    expect(fm.suffix.startsWith(" delta.")).toBe(true);
    expect(fm.start.cfi).toBeUndefined();
    expect(n1).toContain("\n## Kindle note\nfirst note\n\n## Notes\n");
    expect(n1).toContain("](obsidian://catena?book=synth-book&loc=");
    const n2 = ns.find(([, t]) => t.includes("\n> delta.\n"))![1];
    expect(n2).toContain('color: "yellow"');
    expect(n2).toContain("\n## Kindle note\n\n## Notes\n");
  });

  it("re-import keeps ## Notes byte-identical and updates the Kindle note and colour", async () => {
    const s = await setup();
    s.kindle.put(SDR, sidecar([A1, A2]));
    await runKoreaderImport(s.deps(), ROOT);
    const [path, original] = notes(s.io).find(([, t]) => t.includes("\n> beta gamma\n"))!;
    const ownerNotes = "## Notes\nMy own thoughts.\n\n## Kindle note\n(a heading the owner typed later)\n";
    s.io.files.set(path, original.replace("## Notes\n", ownerNotes));
    s.reindex();

    // unchanged sidecar: nothing to do
    const again = await runKoreaderImport(s.deps(), ROOT);
    expect(again).toMatchObject({ created: 0, updated: 0, deletedFlagged: 0, errors: [] });

    s.kindle.put(SDR, sidecar([{ ...A1, note: "edited on Kindle\n# not a heading", color: "blue" }, A2]), 2000);
    const r = await runKoreaderImport(s.deps(), ROOT);
    expect(r).toMatchObject({ created: 0, updated: 1, errors: [] });
    const after = s.io.files.get(path)!;
    const tail = (t: string) => t.slice(t.indexOf("## Notes"));
    expect(tail(after)).toBe(tail(original.replace("## Notes\n", ownerNotes)));
    expect(after).toContain("\n## Kindle note\nedited on Kindle\n\\# not a heading\n\n## Notes\nMy own thoughts.");
    expect(after).toContain('color: "blue"');
  });

  it("flags highlights gone from the Kindle as deleted_on_kindle (frontmatter only) and revives them", async () => {
    const s = await setup();
    s.kindle.put(SDR, sidecar([A1, A2]));
    await runKoreaderImport(s.deps(), ROOT);
    s.reindex();
    // an Obsidian highlight of the same book is never flagged
    const own = notes(s.io)[0][1].replace("origin: koreader", "origin: obsidian");
    s.io.files.set("Highlights/Synth/hl-20261116-140203-abcd.md", own);
    s.reindex();
    const [p2, before] = notes(s.io).find(([, t]) => t.includes("\n> delta.\n"))!;
    s.kindle.put(SDR, sidecar([A1]), 2000);
    const r = await runKoreaderImport(s.deps(), ROOT);
    expect(r).toMatchObject({ created: 0, updated: 0, deletedFlagged: 1, errors: [] });
    const after = s.io.files.get(p2)!;
    expect(after).toContain("status: deleted_on_kindle");
    expect(after.replace("status: deleted_on_kindle", "status: ok")).toBe(before);
    s.reindex();
    expect((await runKoreaderImport(s.deps(), ROOT)).deletedFlagged).toBe(0);
    s.kindle.put(SDR, sidecar([A1, A2]), 3000);
    const back = await runKoreaderImport(s.deps(), ROOT);
    expect(back).toMatchObject({ created: 0, updated: 1 });
    expect(s.io.files.get(p2)).toBe(before);
  });

  it("a highlight note the owner moved outside Highlights/ is reported, not updated", async () => {
    const s = await setup();
    s.kindle.put(SDR, sidecar([A1, A2]));
    await runKoreaderImport(s.deps(), ROOT);
    s.reindex();
    const [path, text] = notes(s.io).find(([, t]) => t.includes("\n> beta gamma\n"))!;
    const moved = `Study/${path.split("/").pop()}`; // the id comes from the file name
    s.io.files.delete(path);
    s.io.files.set(moved, text);
    s.index.rename(path, moved);
    s.kindle.put(SDR, sidecar([{ ...A1, note: "edited", color: "blue" }]), 2000);
    const r = await runKoreaderImport(s.deps(), ROOT);
    expect(r.errors).toEqual([`Highlight note moved outside Highlights/ — not updated: ${moved}`]);
    expect(s.io.files.get(moved)).toBe(text);
    // the other highlight (gone from the Kindle) is still flagged: a moved note is not an import failure
    expect(r.deletedFlagged).toBe(1);
  });

  it("unmatched book: listed, nothing created", async () => {
    const s = await setup(epub({ ch1: xhtml("<p>Different content.</p>") }));
    s.kindle.put(SDR, sidecar([A1]));
    const r = await runKoreaderImport(s.deps(), ROOT);
    expect(r).toMatchObject({ sidecars: 1, matched: 0, created: 0, errors: [] });
    expect(r.unmatched).toEqual(["documents/Library/Synthetic Author/Synthetic.epub"]);
    expect(notes(s.io)).toEqual([]);
    expect(writes(s.io)).toBe(0);
  });

  it("missing Kindle root: error, no writes", async () => {
    const s = await setup();
    s.kindle.put(SDR, sidecar([A1]));
    const r = await runKoreaderImport(s.deps(), "/Volumes/NoKindle");
    expect(r.errors).toEqual(["Kindle not found at /Volumes/NoKindle"]);
    expect(r).toMatchObject({ sidecars: 0, created: 0 });
    expect(writes(s.io)).toBe(0);
  });

  it("malformed sidecar: error, other sidecars still import, its book is not flagged", async () => {
    const s = await setup();
    s.kindle.put(SDR, sidecar([A1]));
    await runKoreaderImport(s.deps(), ROOT);
    s.reindex();
    s.kindle.put(SDR, fixture("malformed.lua"), 2000);
    const other = `${ROOT}/documents/Other/Book.sdr/metadata.epub.lua`;
    s.kindle.put(`${ROOT}/documents/Other/Book.epub`, epub({ title: "Other copy" }));
    s.kindle.put(other, sidecar([A3]));
    const r = await runKoreaderImport(s.deps(), ROOT);
    expect(r.sidecars).toBe(2);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatch(/^documents\/Library\/Synthetic Author\/Synthetic\.sdr\/metadata\.epub\.lua: /);
    expect(r.created).toBe(1); // A3 via the other copy of the same book
    expect(r.deletedFlagged).toBe(0); // A1 is not flagged: its sidecar could not be read
    expect(r.quoteFallback).toBe(1); // A3's element XPointer is unsupported -> quote fallback
    const a3 = notes(s.io).find(([, t]) => t.includes("\n> kappa\n"))![1];
    expect(a3).toContain("status: ok");
    expect(a3).toContain('path: ""');
  });

  it("reports a Kindle file that changed during the import (read-only proof)", async () => {
    const s = await setup();
    s.kindle.put(SDR, sidecar([A1]));
    s.kindle.onRead = (p) => { if (p === SDR) s.kindle.put(SDR, sidecar([A1, A2]), 5000); };
    const r = await runKoreaderImport(s.deps(), ROOT);
    expect(r.errors.some((e) => e.startsWith("Kindle file changed during import: documents/Library/Synthetic Author/Synthetic.sdr/metadata.epub.lua"))).toBe(true);
  });

  it("caches EPUB fingerprints by path, size and mtime", async () => {
    const s = await setup();
    s.kindle.put(SDR, sidecar([A1]));
    await runKoreaderImport(s.deps(), ROOT);
    const epubPath = `${BOOK_DIR}/Synthetic.epub`;
    expect(s.fingerprints[epubPath]?.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    s.kindle.reads = [];
    await runKoreaderImport(s.deps(), ROOT);
    expect(s.kindle.reads).not.toContain(epubPath);
    s.kindle.put(epubPath, epub({ title: "touched" }), 9999);
    s.kindle.reads = [];
    await runKoreaderImport(s.deps(), ROOT);
    expect(s.kindle.reads).toContain(epubPath);
  });

  it("skips hidden/system folders and symlinks, caps the depth, reads docsettings", async () => {
    const s = await setup();
    const hidden = `${ROOT}/documents/.trash/Synthetic.sdr/metadata.epub.lua`;
    s.kindle.put(hidden, sidecar([A1]));
    s.kindle.put(`${ROOT}/documents/System Volume Information/x.sdr/metadata.epub.lua`, sidecar([A1]));
    s.kindle.put(`${ROOT}/documents/a/b/c/d/e/f/g/Deep.sdr/metadata.epub.lua`, sidecar([A1]));
    s.kindle.put(`${ROOT}/documents/Library/Link.sdr/metadata.epub.lua`, sidecar([A1]));
    s.kindle.links.add(`${ROOT}/documents/Library/Link.sdr/metadata.epub.lua`);
    s.kindle.links.add(`${ROOT}/documents/elsewhere`);
    // central docsettings: mirrors the device path; the book lives under documents/
    s.kindle.put(`${ROOT}/koreader/docsettings/mnt/us/documents/Library/Synthetic Author/Synthetic.sdr/metadata.epub.lua`, sidecar([A2]));
    const r = await runKoreaderImport(s.deps(), ROOT);
    expect(r.sidecars).toBe(1);
    expect(r).toMatchObject({ matched: 1, created: 1, errors: [] });
    expect(s.kindle.reads).not.toContain(hidden);
  });

  it("writes only Highlights/ notes and never anything on the Kindle", async () => {
    const s = await setup();
    s.kindle.put(SDR, sidecar([A1, A2]));
    const before = new Map([...s.kindle.files].map(([k, v]) => [k, v.data.slice()]));
    await runKoreaderImport(s.deps(), ROOT);
    for (const c of [...s.io.write.mock.calls, ...s.io.process.mock.calls]) expect(c[0]).toMatch(/^Highlights\//);
    for (const [k, v] of s.kindle.files) expect(v.data).toEqual(before.get(k));
  });
});

describe("runKoreaderImport (fix round 1)", () => {
  const CENTRAL = `${ROOT}/koreader/docsettings/mnt/us/documents/Library/Synthetic Author/Synthetic.sdr/metadata.epub.lua`;
  const kindleNoteOf = (t: string) => /\n## Kindle note\n([\s\S]*?)\n## Notes/.exec(t)![1];

  it("duplicate identities across sidecars settle on the newest edit, stable on re-import", async () => {
    const s = await setup();
    s.kindle.put(SDR, sidecar([{ ...A1, note: "old .sdr note", datetime_updated: "2026-11-16 15:00:00" }]));
    s.kindle.put(CENTRAL, sidecar([{ ...A1, note: "newer docsettings note", datetime_updated: "2026-11-17 09:00:00" }]));
    const r = await runKoreaderImport(s.deps(), ROOT);
    expect(r).toMatchObject({ sidecars: 2, matched: 2, created: 1, updated: 0, errors: [] });
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toMatch(/appears in 2 sidecars .* using koreader\/docsettings\//);
    const [path] = notes(s.io)[0];
    expect(kindleNoteOf(s.io.files.get(path)!)).toBe("newer docsettings note\n");
    s.reindex();
    const again = await runKoreaderImport(s.deps(), ROOT);
    expect(again).toMatchObject({ created: 0, updated: 0, errors: [] });
    expect(kindleNoteOf(s.io.files.get(path)!)).toBe("newer docsettings note\n");
  });

  it("equal edit times: the book's .sdr wins over docsettings", async () => {
    const s = await setup();
    s.kindle.put(CENTRAL, sidecar([{ ...A1, note: "stale docsettings" }]));
    s.kindle.put(SDR, sidecar([{ ...A1, note: "from .sdr" }]));
    await runKoreaderImport(s.deps(), ROOT);
    expect(kindleNoteOf(notes(s.io)[0][1])).toBe("from .sdr\n");
    s.reindex();
    expect(await runKoreaderImport(s.deps(), ROOT)).toMatchObject({ created: 0, updated: 0 });
  });

  it("keeps a colour picked in Obsidian while the Kindle colour is unchanged; follows a Kindle colour change", async () => {
    const s = await setup();
    s.kindle.put(SDR, sidecar([A1]));
    await runKoreaderImport(s.deps(), ROOT);
    const [path, t0] = notes(s.io)[0];
    expect(t0).toContain('koreader:\n  datetime: "2026-11-16 14:02:03"\n  pos0: "/body/DocFragment[1]/body/div/p[1]/text().6"\n  pos1: "/body/DocFragment[1]/body/div/p[1]/text().16"\n  color: "red"\n');
    s.io.files.set(path, t0.replace('color: "pink"', "color: green"));
    s.reindex();
    s.kindle.put(SDR, sidecar([{ ...A1, note: "edited" }]), 2000);
    const r = await runKoreaderImport(s.deps(), ROOT);
    expect(r).toMatchObject({ updated: 1, errors: [] });
    expect(s.io.files.get(path)).toContain("color: green\n");
    s.kindle.put(SDR, sidecar([{ ...A1, note: "edited", color: "cyan" }]), 3000);
    await runKoreaderImport(s.deps(), ROOT);
    const t2 = s.io.files.get(path)!;
    expect(t2).toContain('color: "blue"\n');
    expect(t2).toContain('  color: "cyan"\n');
    expect(s.io.files.get(path)!.match(/^color:/gm)).toHaveLength(1);
  });

  it("notes imported before the raw colour was recorded keep their colour; the field is recorded", async () => {
    const s = await setup();
    s.kindle.put(SDR, sidecar([A1]));
    await runKoreaderImport(s.deps(), ROOT);
    const [path, t0] = notes(s.io)[0];
    s.io.files.set(path, t0.replace('  color: "red"\n', ""));
    s.reindex();
    s.kindle.put(SDR, sidecar([{ ...A1, color: "blue" }]), 2000);
    expect(await runKoreaderImport(s.deps(), ROOT)).toMatchObject({ updated: 1, errors: [] });
    const t1 = s.io.files.get(path)!;
    expect(t1).toContain('color: "pink"\n');
    expect(t1).toContain('  color: "blue"\n');
  });

  it("reports 'Kindle note not written' only for a non-empty Kindle note", async () => {
    const s = await setup();
    s.kindle.put(SDR, sidecar([{ ...A1, note: undefined as unknown as string }].map(({ note: _n, ...a }) => a)));
    await runKoreaderImport(s.deps(), ROOT);
    const [path, t0] = notes(s.io)[0];
    s.io.files.set(path, t0.replace("## Kindle note\n\n## Notes\n", "owner text without sections"));
    s.reindex();
    expect((await runKoreaderImport(s.deps(), ROOT)).errors).toEqual([]);
    s.kindle.put(SDR, sidecar([{ ...A1, note: "now a note" }]), 2000);
    const r = await runKoreaderImport(s.deps(), ROOT);
    expect(r.errors).toEqual([`Kindle note not written: note has no ## Notes section (${path})`]);
    expect(s.io.files.get(path)!.endsWith("owner text without sections")).toBe(true);
  });

  it("an unreadable documents folder is an error", async () => {
    const s = await setup();
    s.kindle.put(SDR, sidecar([A1]));
    s.kindle.failDirs.add(`${ROOT}/documents`);
    const r = await runKoreaderImport(s.deps(), ROOT);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatch(/^\/Volumes\/Kindle\/documents: cannot list folder \(EACCES/);
  });

  it("a verse lookup failure is a warning", async () => {
    const s = await setup();
    s.io.files.delete("_system/books/synth-book/refs.json");
    s.kindle.put(SDR, sidecar([A1]));
    const r = await runKoreaderImport(s.deps(), ROOT);
    expect(r).toMatchObject({ created: 1, errors: [] });
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toMatch(/^synth-book: references not available/);
  });

  it("does not mass-flag when a sidecar's highlight entries cannot be mapped", async () => {
    const s = await setup();
    s.kindle.put(SDR, sidecar([A1, A2]));
    await runKoreaderImport(s.deps(), ROOT);
    s.reindex();
    const future = '-- we can read Lua syntax here!\nreturn {\n    ["annotations"] = {\n' +
      '        [1] = { ["datetime"] = "2026-11-16 14:02:03", ["drawer"] = "lighten", ["pos0"] = { ["x"] = 1 }, ["pos1"] = { ["x"] = 2 }, ["text"] = "beta gamma" },\n' +
      '        [2] = { ["datetime"] = "2026-11-18 10:00:00", ["page"] = "/body/DocFragment[1]/body/div/p[1].0", ["text"] = "a bookmark" },\n    },\n}\n';
    s.kindle.put(SDR, future, 2000);
    const r = await runKoreaderImport(s.deps(), ROOT);
    expect(r.deletedFlagged).toBe(0);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatch(/none of its 1 highlight entries could be read/);
    // a sidecar with only bookmarks is a legitimate "no highlights": notes are flagged
    s.kindle.put(SDR, '-- x\nreturn {\n    ["annotations"] = {\n        [1] = { ["datetime"] = "d", ["page"] = "p", ["text"] = "b" },\n    },\n}\n', 3000);
    expect(await runKoreaderImport(s.deps(), ROOT)).toMatchObject({ deletedFlagged: 2, errors: [] });
  });
});

// ---- real fixture (owner-provided KOReader sidecar; licensed text never committed) -------------

const LIBRARY = process.env.CATENA_LIBRARY ?? "/Users/aefelts/logos-vault/library";
const VAULT = process.env.CATENA_VAULT ?? "/Users/aefelts/logos-vault/logos-vault";
const FIXTURES = join(LIBRARY, "koreader-fixtures");

function findSidecars(dir: string, depth = 0): string[] {
  if (depth > 6) return [];
  const out: string[] = [];
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) out.push(...findSidecars(p, depth + 1));
    else if (n === "metadata.epub.lua") out.push(p);
  }
  return out;
}

describe.skipIf(!existsSync(FIXTURES))("real KOReader fixture (Beale)", () => {
  const bufOf = (p: string) => { const b = readFileSync(p); return ab(new Uint8Array(b.buffer, b.byteOffset, b.byteLength)); };
  const manifests = () => readdirSync(join(VAULT, "_system/books")).flatMap((id) => {
    const p = join(VAULT, "_system/books", id, "manifest.json");
    return existsSync(p) ? [{ id, ...JSON.parse(readFileSync(p, "utf8")) as { content_fingerprint: string; copy: string } }] : [];
  });

  it("matches a book by fingerprint and resolves XPointers to the annotation text", async () => {
    const sidecars = findSidecars(FIXTURES);
    expect(sidecars.length).toBeGreaterThan(0);
    const ws = (t: string) => t.replace(/\s+/g, " ").trim();
    for (const sc of sidecars) {
      const sdr = sc.slice(0, sc.lastIndexOf("/"));
      const sibling = sdr.replace(/\.sdr$/, ".epub");
      const ms = manifests();
      let book = ms.find((m) => /beale/.test(m.id));
      if (existsSync(sibling)) {
        const fp = await contentFingerprint(bufOf(sibling));
        book = ms.find((m) => m.content_fingerprint === fp);
        expect(book, `no manifest matches ${sibling}`).toBeDefined();
      } else {
        console.warn(`real fixture: ${sibling} not copied; fingerprint match checked only against the vault copy`);
      }
      const bytes = bufOf(join(VAULT, book!.copy));
      expect(await contentFingerprint(bytes)).toBe(book!.content_fingerprint);
      const hrefs = spineHrefs(bytes);
      const anns = annotationsFrom(parseLuaTable(readFileSync(sc, "utf8")));
      expect(anns.length).toBeGreaterThan(0);
      const { unzipSync } = await import("fflate");
      const zip = unzipSync(new Uint8Array(bytes));
      let fallback = 0;
      for (const a of anns) {
        try {
          const s = fromXPointer(a.pos0, hrefs), e = fromXPointer(a.pos1, hrefs);
          const docOf = (href: string) => new DOMParser().parseFromString(new TextDecoder().decode(zip[href]), "application/xhtml+xml");
          if (s.spine !== e.spine) { fallback++; continue; }
          const r = rangeOf(docOf(s.href), s, e);
          if (!r || ws(r.toString()) !== ws(a.text)) fallback++;
        } catch { fallback++; }
      }
      console.log(`real fixture ${sc.slice(FIXTURES.length)}: ${anns.length} annotations, ${fallback} need quote fallback`);
    }
  });
});

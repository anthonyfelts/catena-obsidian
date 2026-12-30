import { describe, expect, it } from "vitest";
import { Store } from "../src/core/store";
import { REGION_END, REGION_START } from "../src/core/verify";
import { hasOwnerWriting, removeFromVault, removeReference } from "../src/jobs/removeBook";
import { memImportIO } from "./stubs/memImportIO";

const note = (intro = "", notes = "", extra = "") =>
  `---\ntype: book\nbook_id: b\ntitle: "B"\nauthor: "A"\ncontent_fingerprint: 1\n${extra}---\n# B\n\n${intro}${REGION_START}\n- [x](y)\n\n${REGION_END}\n\n## Notes\n\n${notes}`;
const vault = (n = note()) => memImportIO({
  "_system/settings.json": JSON.stringify({ default_translation: "bsb", translations: { bsb: "BSB", esv: "ESV" } }),
  "_system/epubs/b.epub": "E", "_system/books/b/refs.json": "{}", "_system/books/b/overrides.json": "{}", "_system/books/bb/refs.json": "{}",
  "_system/epubs/esv.epub": "E", "_system/bibles/esv/manifest.json": "{}", "_system/bibles/bsb/manifest.json": "{}", "_system/epubs/bsb.epub": "E",
  "Books/B.md": n, "Highlights/B/h1.md": "h", "Bible/Genesis/Genesis 1.md": "p",
});
const book = { kind: "book" as const, id: "b", notePath: "Books/B.md" };

describe("hasOwnerWriting", () => {
  it("is false only for the importer's own note", () => {
    expect(hasOwnerWriting(note())).toBe(false);
    expect(hasOwnerWriting(note().replace(/\n/g, "\r\n"))).toBe(false);
    expect(hasOwnerWriting(note("", "a word"))).toBe(true);
    expect(hasOwnerWriting(note("before the list\n"))).toBe(true);
    expect(hasOwnerWriting(note("", "", "rating: 5\n"))).toBe(true);
    expect(hasOwnerWriting(note().replace(REGION_END, ""))).toBe(true);
  });
});

describe("removeFromVault", () => {
  it("moves the book's own files to the trash, its data last", async () => {
    const io = vault();
    expect(await removeFromVault(io, book)).toEqual({ noteKept: false });
    expect(io.trashed).toEqual(["Books/B.md", "_system/epubs/b.epub", "_system/books/b"]);
    expect(io.log).toEqual([]);
    expect(io.files.has("Highlights/B/h1.md") && io.files.has("_system/books/bb/refs.json")).toBe(true);
  });
  it("keeps a note with writing in it, including words typed a moment ago", async () => {
    const io = vault();
    const r = await removeFromVault(io, book, async (p) => io.set(p, note("", "just typed")));
    expect(r.noteKept).toBe(true);
    expect(io.text("Books/B.md")).toBe(note("", "just typed"));
    expect((await new Store(io).books()).some((b) => b.bookId === "b")).toBe(false);
  });
  it("can be repeated when it was interrupted", async () => {
    const io = vault();
    io.failOn = "_system/books/b";
    await expect(removeFromVault(io, book)).rejects.toThrow("disk full");
    io.failOn = "";
    await removeFromVault(io, book);
    expect(io.files.has("_system/books/b/refs.json")).toBe(false);
  });
  it("removes a Bible, but never the default one", async () => {
    const io = vault();
    await removeFromVault(io, { kind: "bible", id: "esv", notePath: null });
    expect(JSON.parse(io.text("_system/settings.json"))).toEqual({ default_translation: "bsb", translations: { bsb: "BSB" } });
    expect(io.trashed).toEqual(["_system/epubs/esv.epub", "_system/bibles/esv"]);
    await expect(removeFromVault(io, { kind: "bible", id: "bsb", notePath: null })).rejects.toThrow("default Bible");
    expect(io.trashed).toHaveLength(2);
  });
  it("refuses a strange id and never trashes a note outside Books", async () => {
    const io = vault();
    await expect(removeFromVault(io, { ...book, id: "../x" })).rejects.toThrow("invalid");
    await removeFromVault(io, { ...book, notePath: "Bible/Genesis/Genesis 1.md" });
    expect(io.files.has("Bible/Genesis/Genesis 1.md")).toBe(true);
  });
});

describe("removeReference", () => {
  it("trashes only the chosen lexicon or dictionary", async () => {
    const io = memImportIO({ "_system/lexicons/bdag/index.json": "{}", "_system/lexicons/bdag/entries/alpha.json": "{}", "_system/lexicons/abbott-smith/index.json": "{}", "_system/dictionaries/abd/index.json": "{}" });
    await removeReference(io, { kind: "lexicons", id: "bdag" });
    expect([...io.files.keys()].sort()).toEqual(["_system/dictionaries/abd/index.json", "_system/lexicons/abbott-smith/index.json"]);
    await expect(removeReference(io, { kind: "lexicons", id: "../x" as "bdag" })).rejects.toThrow("invalid id");
  });
});

import { describe, expect, it, vi } from "vitest";
import { ImportWriter, mergePage } from "../src/jobs/importWriter";
import { REGION_END, REGION_START } from "../src/core/verify";
import { memImportIO, bytes } from "./stubs/memImportIO";

const page = (label: string, verse: string, notes = "") =>
  `---\ntype: study-page\nbook: Genesis\nchapter: 1\ntext: ${label}\n---\n# Genesis 1\n\n${REGION_START}\n**1** ${verse} ^v1\n\n${REGION_END}\n\n## Notes\n\n${notes}`;
const P = "Bible/Genesis/Genesis 1.md";
const out = (o: Record<string, string>) => new Map(Object.entries(o).map(([k, v]) => [k, new Uint8Array(bytes(v))]));

describe("mergePage", () => {
  it("equals the importer's page when nothing else changed", () => {
    expect(mergePage(page("NASB 2020", "old"), page("BSB", "new"), "BSB")).toBe(page("BSB", "new"));
  });
  it("keeps everything the user wrote, before and after the markers", () => {
    const mine = page("NASB 2020", "old", "typed a moment ago  \n").replace("# Genesis 1", "# Genesis 1\nmy intro");
    expect(mergePage(mine, page("BSB", "new"), "BSB")).toBe(page("BSB", "new", "typed a moment ago  \n").replace("# Genesis 1", "# Genesis 1\nmy intro"));
  });
  it("keeps the page's own line endings", () => {
    const crlf = page("NASB 2020", "old", "x\n").replace(/\n/g, "\r\n");
    expect(mergePage(crlf, page("BSB", "new"), "BSB")).toBe(page("BSB", "new", "x\n").replace(/\n/g, "\r\n"));
  });
  it("leaves a page with damaged markers alone", () => {
    expect(mergePage("all mine", page("BSB", "new"), "BSB")).toBeNull();
    expect(mergePage(page("A", "old") + REGION_END, page("BSB", "new"), "BSB")).toBeNull();
  });
  it("changes only a plain text: label, keeping comments and `$` in labels literal", () => {
    expect(mergePage(page("NASB 2020 # mine", "o"), page("x", "n"), "$& B")).toContain("\ntext: $& B # mine\n");
    expect(mergePage(page('"quoted"', "o"), page("x", "n"), "BSB")).toContain('\ntext: "quoted"\n');
    expect(mergePage(page("one\n  two", "o"), page("x", "n"), "BSB")).toContain("\ntext: one\n  two\n");
    expect(mergePage(`text: body\n${REGION_START}o${REGION_END}`, page("x", "n"), "BSB")).toMatch(/^text: body\n/);
  });
});

describe("ImportWriter", () => {
  const all = () => out({
    "_system/settings.json": "{}", "_system/bibles/bsb/manifest.json": "{}", [P]: page("BSB", "new"),
    "_system/bibles/bsb/versemap.json": "{}", "_system/epubs/bsb.epub": "EPUB", "_system/greek/tagnt/chapters/John/1.json": "{}",
  });

  it("writes EPUB, data, pages, manifests and settings in that order", async () => {
    const io = memImportIO();
    const r = await new ImportWriter(io).write(all(), [], "BSB");
    expect(r).toEqual({ created: 1, updated: 0, skipped: [] });
    const order = io.log.filter((l) => l !== "_system/epubs/bsb.epub.tmp");
    expect(order[0]).toBe("_system/epubs/bsb.epub");
    expect(order.slice(-3)).toEqual([P, "_system/bibles/bsb/manifest.json", "_system/settings.json"]);
    expect([...io.files.keys()].some((k) => k.endsWith(".tmp"))).toBe(false);
  });

  it("reads the page again just before writing, so text typed meanwhile is kept", async () => {
    const io = memImportIO({ [P]: page("NASB 2020", "old") });
    const flush = vi.fn(async () => { io.set(P, page("NASB 2020", "old", "typed late")); });
    const r = await new ImportWriter(io, { flush }).write(out({ [P]: page("BSB", "new") }), [], "BSB");
    expect(io.text(P)).toBe(page("BSB", "new", "typed late"));
    expect(r.updated).toBe(1);
  });

  it("lists damaged pages without touching them", async () => {
    const io = memImportIO({ [P]: "mine" });
    expect((await new ImportWriter(io).write(out({ [P]: page("BSB", "new") }), [], "BSB")).skipped).toEqual([P]);
    expect(io.text(P)).toBe("mine");
  });

  it.each([
    "Notes/a.md", "Highlights/x.md", "_system/books/a/overrides.json", "Bible/Genesis/My notes.md", ".obsidian/app.json",
    "_system/../x.md", "/etc/x", "_system/epubs/../../a.epub",
  ])("refuses %s before writing anything", async (path) => {
    const io = memImportIO();
    await expect(new ImportWriter(io).write(new Map([...all(), [path, new Uint8Array()]]), [], "BSB")).rejects.toThrow("ForbiddenWrite");
    expect(io.log).toEqual([]);
  });

  it("removes only old Greek data", async () => {
    const io = memImportIO({ "_system/greek/tagnt/lemmas/x.json": "{}", "Bible/a.md": "x" });
    await new ImportWriter(io).write(new Map(), ["_system/greek/tagnt/lemmas/x.json"], "BSB");
    expect([...io.files.keys()]).toEqual(["Bible/a.md"]);
    await expect(new ImportWriter(io).write(new Map(), ["Bible/a.md"], "BSB")).rejects.toThrow("ForbiddenWrite");
  });

  it("never replaces a different EPUB copy", async () => {
    const io = memImportIO({ "_system/epubs/bsb.epub": "OTHER" });
    await expect(new ImportWriter(io).write(all(), [], "BSB")).rejects.toThrow("different file");
    expect(io.log).toEqual([]);
  });

  it("a failed write stops before the settings, and running again finishes it", async () => {
    const io = memImportIO();
    io.failOn = P;
    await expect(new ImportWriter(io).write(all(), [], "BSB")).rejects.toThrow("disk full");
    expect(io.files.has("_system/settings.json")).toBe(false);
    io.failOn = "";
    await new ImportWriter(io).write(all(), [], "BSB");
    expect(io.text(P)).toBe(page("BSB", "new"));
    expect(io.files.has("_system/settings.json")).toBe(true);
  });
});

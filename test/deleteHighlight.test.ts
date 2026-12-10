import { describe, expect, it, vi } from "vitest";
import { hasOwnerText, kindleIdOf, koreaderId, renderNote, replaceKindleSection, type Highlight } from "../src/core/highlight";
import { ForbiddenWrite, HighlightNoteMoved, SafeWriter, type VaultIO } from "../src/core/store";

const LOC = { spine: 0, href: "a.xhtml", path: "/p[1]", text: 1, offset: 0 };
const KO = { datetime: "2026-11-16 14:02:03", pos0: "/body/DocFragment[1]/body/p[1]/text().0", pos1: "/body/DocFragment[1]/body/p[1]/text().4" };
const hl = (over: Partial<Highlight> = {}): Highlight => ({
  id: "hl-1", bookId: "b", bookTitle: "B", start: LOC, end: LOC, quote: "one\n\ntwo", prefix: "", suffix: "",
  color: "yellow", origin: "obsidian", created: "2026-12-10T10:00", verses: [], status: "ok", ...over,
});
const note = (h = hl()) => renderNote(h, "[B](obsidian://catena?book=b)");

describe("hasOwnerText", () => {
  it("is false for an untouched note, LF or CRLF, or only blank lines added", () => {
    expect(hasOwnerText(note())).toBe(false);
    expect(hasOwnerText(note().replace(/\n/g, "\r\n"))).toBe(false);
    expect(hasOwnerText(note() + "\n  \n\t\n")).toBe(false);
  });
  it("is true for text under ## Notes", () => {
    expect(hasOwnerText(note() + "a thought\n")).toBe(true);
    expect(hasOwnerText(note() + "> a quote I added\n")).toBe(true);
  });
  it("is true for text the owner put elsewhere in the note", () => {
    expect(hasOwnerText(note().replace("## Kindle note", "stray thought\n\n## Kindle note"))).toBe(true);
    expect(hasOwnerText(note().replace("## Notes\n", "## My heading\n"))).toBe(true);
  });
  it("ignores a Kindle note only while the Kindle still has it", () => {
    const ko = hl({ origin: "koreader", koreader: KO });
    const text = (h: Highlight) => replaceKindleSection(note(h), "typed on the Kindle").text;
    expect(hasOwnerText(text(ko))).toBe(false);
    expect(hasOwnerText(text({ ...ko, status: "deleted_on_kindle" }))).toBe(true);
    expect(hasOwnerText(text(hl()))).toBe(true);
  });
});

describe("kindleIdOf", () => {
  it("is the import identity even when the note file was renamed; null for Obsidian highlights", async () => {
    const want = await koreaderId("b", KO.datetime, KO.pos0);
    expect(await kindleIdOf(hl({ id: "my own name", origin: "koreader", koreader: KO }))).toBe(want);
    expect(await kindleIdOf(hl())).toBeNull();
  });
});

describe("SafeWriter.trashHighlight", () => {
  const io = (files: Record<string, string>) => ({
    read: vi.fn(async (p: string) => { if (!(p in files)) throw new Error("ENOENT " + p); return files[p]; }),
    trash: vi.fn(async (p: string) => { delete files[p]; }),
    remove: vi.fn(), write: vi.fn(), process: vi.fn(),
  });
  it("moves a highlight note to the trash, never deletes it outright", async () => {
    const files = { "Highlights/B/hl-1.md": note() };
    const m = io(files);
    await new SafeWriter(m as unknown as VaultIO).trashHighlight("Highlights/B/hl-1.md");
    expect(m.trash.mock.calls).toEqual([["Highlights/B/hl-1.md"]]);
    expect(m.remove).not.toHaveBeenCalled();
  });
  it("refuses everything else", async () => {
    const text = note();
    const paths = [
      "Bible/Matthew/Matthew 5.md", "Books/B.md", "_system/epubs/b.epub", "Highlights/All highlights.base", "Highlights",
      "Highlights/../Books/B.md", "/Highlights/B/hl-1.md", "library/x.epub",
    ];
    const m = io({ ...Object.fromEntries(paths.map((p) => [p, text])), "Highlights/mine.md": "# An ordinary note\n" });
    const w = new SafeWriter(m as unknown as VaultIO);
    for (const p of [...paths, "Highlights/mine.md"]) await expect(w.trashHighlight(p), p).rejects.toBeInstanceOf(ForbiddenWrite);
    await expect(w.trashHighlight("Elsewhere/hl-1.md")).rejects.toBeInstanceOf(HighlightNoteMoved);
    expect(m.trash).not.toHaveBeenCalled();
  });
});

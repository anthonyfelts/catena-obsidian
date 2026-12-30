// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("obsidian", () => ({ Notice: class {} }));
vi.mock("../src/ui/ReaderView", () => ({ openReader: vi.fn(async () => {}) }));
vi.mock("../src/ui/DictionaryPanel", () => ({ revealDictionaryPanel: vi.fn() }));

import { BookTexts } from "../src/core/bookText";
import { renderCommentary } from "../src/ui/commentary";
import { openReader } from "../src/ui/ReaderView";

beforeAll(() => {
  const P = HTMLElement.prototype as any;
  P.createEl = function (tag: string, o: { text?: string; cls?: string; attr?: Record<string, string> } = {}) {
    const el = document.createElement(tag);
    if (o.text) el.textContent = o.text;
    if (o.cls) el.className = o.cls;
    for (const [k, v] of Object.entries(o.attr ?? {})) el.setAttribute(k, v);
    this.appendChild(el);
    return el;
  };
  P.createDiv = function (o?: object) { return this.createEl("div", o); };
  P.createSpan = function (o?: object) { return this.createEl("span", o); };
  P.setText = function (t: string) { this.textContent = t; };
});
beforeEach(() => vi.mocked(openReader).mockClear());

const loc = (path: string, offset = 0, spine = 0) => ({ spine, href: `f${spine}.xhtml`, path, text: 1, offset });
const PAGES = [
  '<p><b>43-45</b> Tale<a href="n.xhtml#n1"><sup>1</sup></a></p><p>see v. 28 here</p><p><b>46</b> Next</p>',
  "<p>carried over</p>",
  '<p id="n1">1. The note text.</p>',
];
const section = { label: "12:43-45", book: "Matthew", start: loc("/p[1]/b"), parts: [{ start: loc("/p[1]/b"), end: loc("/p[2]", 14) }, { start: loc("/p", 0, 1), end: loc("/p", 12, 1) }] };
const file = (id: string, sections = [section]) => ({ book_id: id, style: "numbered", sections, verses: { "Matthew 12:44": sections.map((_, i) => i) } });

function setup(files: Record<string, unknown>, o: { fail?: boolean; collapsed?: string[]; pages?: string[] } = {}) {
  const pages = o.pages ?? PAGES;
  const parse = (b: string) => new DOMParser().parseFromString(`<html xmlns="http://www.w3.org/1999/xhtml"><body>${b}</body></html>`, "application/xhtml+xml");
  const open = vi.fn(async () => {
    if (o.fail) throw new Error("bad zip");
    return {
      sections: pages.map((p, i) => ({ id: `f${i}.xhtml`, createDocument: async () => parse(p), resolveHref: (h: string) => h })),
      resolveHref: () => ({ index: 2, anchor: (d: Document) => d.getElementById("n1") }), destroy: vi.fn(),
    } as any;
  });
  const ref = { id: "r", start: loc("/p[2]", 4), end: loc("/p[2]", 9), label: "v. 28", target: { book: "Matthew", chapter: 12, verse: 28, chapter_end: 12, verse_end: 28 }, confidence: "local", snippet: "" };
  const plugin = {
    settings: { collapsedSources: o.collapsed ?? [] }, saveSettings: vi.fn(async () => {}),
    store: {
      books: async () => Object.keys(files).map((id) => ({ bookId: id, title: id, name: `Name ${id}`, kind: "book" })),
      sections: async (id: string) => files[id], refs: async () => ({ refs: [ref] }), overrides: async () => ({ overrides: [] }),
    },
  } as any;
  const panel = document.createElement("div"), host = document.createElement("div");
  const ctx = { texts: new BookTexts(open), host, isCurrent: () => true, onVerse: vi.fn(), expanded: new Set<string>() };
  return { plugin, panel, host, ctx, open };
}
const settle = () => new Promise((r) => setTimeout(r, 20));

describe("renderCommentary", () => {
  it("shows the whole section of each book that covers the verse", async () => {
    const s = setup({ a: file("a"), none: null, b: file("b") });
    expect(await renderCommentary(s.plugin, s.panel, "Matthew 12:44", s.ctx)).toBe(2);
    await settle();
    expect([...s.panel.querySelectorAll(".catena-sp-group-title")].map((e) => e.textContent)).toEqual(["Name a", "Name b"]);
    const item = s.panel.querySelector(".catena-cm-item")!;
    expect(item.querySelector(".catena-cm-label")!.textContent).toBe("12:43-45");
    expect([...item.querySelectorAll(".catena-cm-text p")].map((p) => p.textContent)).toEqual(["43-45 Tale1", "see v. 28 here", "carried over"]);
  });

  it("adds nothing when no book covers the verse", async () => {
    const s = setup({ a: file("a"), none: null });
    expect(await renderCommentary(s.plugin, s.panel, "Genesis 1:1", s.ctx)).toBe(0);
    expect(s.panel.childNodes).toHaveLength(0);
    expect(s.open).not.toHaveBeenCalled();
  });

  it("returns before any book text is read, and does not open folded books", async () => {
    const s = setup({ a: file("a"), b: file("b") }, { collapsed: ["commentary:a"] });
    await renderCommentary(s.plugin, s.panel, "Matthew 12:44", s.ctx);
    expect(s.panel.querySelector(".catena-cm-text")!.textContent).toBe("Loading…");
    await settle();
    expect(s.open.mock.calls).toEqual([["b"]]);
    s.panel.querySelector<HTMLElement>(".catena-sp-group-head")!.click();
    await settle();
    expect(s.open.mock.calls).toEqual([["b"], ["a"]]);
    expect(s.panel.querySelector(".catena-cm-text")!.textContent).toContain("Tale");
  });

  it("drops the text when the owner has moved to another verse", async () => {
    const s = setup({ a: file("a") });
    s.ctx.isCurrent = () => false;
    await renderCommentary(s.plugin, s.panel, "Matthew 12:44", s.ctx);
    await settle();
    expect(s.panel.querySelector(".catena-cm-text")!.textContent).toBe("Loading…");
  });

  it("an unreadable book says so and can still be opened", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const s = setup({ a: file("a") }, { fail: true });
    await renderCommentary(s.plugin, s.panel, "Matthew 12:44", s.ctx);
    await settle();
    expect(s.panel.querySelector(".catena-cm-text")!.textContent).toBe("Could not read this book's text.");
    s.panel.querySelector<HTMLElement>(".catena-cm-open")!.click();
    expect(openReader).toHaveBeenCalledWith(s.plugin, "a", { loc: section.start }, false);
    err.mockRestore();
  });

  it("references go to their verse; note markers open a popup", async () => {
    const s = setup({ a: file("a") });
    await renderCommentary(s.plugin, s.panel, "Matthew 12:44", s.ctx);
    await settle();
    s.panel.querySelector<HTMLElement>(".catena-cm-ref")!.click();
    expect(s.ctx.onVerse).toHaveBeenCalledWith("Matthew 12:28");
    s.panel.querySelector<HTMLElement>(".catena-cm-note")!.click();
    await settle();
    expect(s.host.querySelector(".catena-footnote-body")!.textContent).toBe("1. The note text.");
    s.host.querySelector<HTMLElement>(".catena-footnote-go")!.click();
    expect(openReader).toHaveBeenCalledWith(s.plugin, "a", { href: "n.xhtml#n1" });
    expect(s.host.querySelector(".catena-footnote")).toBeNull();
  });

  it("shortens long sections, and remembers Show all while on the verse", async () => {
    const long = "word ".repeat(400).trim();
    const sec = { ...section, parts: [{ start: loc("/p"), end: loc("/p", long.length) }] };
    const s = setup({ a: file("a", [sec]) }, { pages: [`<p>${long}</p>`] });
    await renderCommentary(s.plugin, s.panel, "Matthew 12:44", s.ctx);
    await settle();
    const text = s.panel.querySelector(".catena-cm-text")!, more = s.panel.querySelector<HTMLElement>(".catena-cm-more")!;
    expect(text.classList.contains("is-short")).toBe(true);
    more.click();
    expect(text.classList.contains("is-short")).toBe(false);
    expect(more.textContent).toBe("Show less");
    const again = document.createElement("div");
    await renderCommentary(s.plugin, again, "Matthew 12:44", s.ctx);
    await settle();
    expect(again.querySelector(".catena-cm-text")!.classList.contains("is-short")).toBe(false);
  });
});

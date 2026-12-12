// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("obsidian", () => ({ Notice: class {}, MarkdownRenderChild: class {} }));

import { greekWordActions, renderGreekLine } from "../src/ui/greekLine";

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
  P.addClass = function (c: string) { this.classList.add(c); };
  P.appendText = function (t: string) { this.appendChild(document.createTextNode(t)); };
});

const w = (surface: string, lemma: string) => ({ surface, translit: "", clean: surface, lemma, strongs: "", morph: "N-NSM", gloss: "" });
const CHAPTER = { "3": [w("Μακάριοι", "μακάριος"), w("οἱ", "ὁ"), w("πτωχοὶ", "πτωχός")], "4": [] };

function setup(over: { show?: boolean; chapter?: unknown; gloss?: boolean } = {}) {
  const greekChapter = vi.fn(async (book: string) => (book === "Matthew" && over.chapter !== null ? (over.chapter as any) ?? CHAPTER : null));
  const plugin = { settings: { showGreek: over.show ?? true, showGreekGloss: over.gloss ?? false }, store: { greekChapter } } as any;
  return { plugin, parent: document.createElement("div"), greekChapter };
}

describe("renderGreekLine", () => {
  beforeEach(() => { greekWordActions.click = undefined; });

  it("renders the label and one link per word", async () => {
    const { plugin, parent } = setup();
    expect(await renderGreekLine(plugin, parent, "Matthew 5:3")).toBe(true);
    expect(parent.querySelector(".catena-sp-compare-label")!.textContent).toBe("NA28: ");
    const words = Array.from(parent.querySelectorAll<HTMLElement>("a.catena-greek-word"));
    expect(words.map((a) => a.textContent)).toEqual(["Μακάριοι", "οἱ", "πτωχοὶ"]);
    expect(words.map((a) => a.dataset.lemma)).toEqual(["μακάριος", "ὁ", "πτωχός"]);
    expect(words.map((a) => a.dataset.index)).toEqual(["0", "1", "2"]);
    expect(words[0].dataset.verse).toBe("Matthew 5:3");
    expect(words[0].dataset.morph).toBe("N-NSM");
    expect(words[0].getAttribute("href")).toBe("#");
  });

  it("omits the label and emphasizes a word", async () => {
    const { plugin, parent } = setup();
    await renderGreekLine(plugin, parent, "Matthew 5:3", { label: false, emphasize: 1 });
    expect(parent.querySelector(".catena-sp-compare-label")).toBeNull();
    const words = Array.from(parent.querySelectorAll(".catena-greek-word"));
    expect(words.map((a) => a.classList.contains("is-emphasized"))).toEqual([false, true, false]);
  });

  it("renders nothing for an OT verse", async () => {
    const { plugin, parent, greekChapter } = setup();
    expect(await renderGreekLine(plugin, parent, "Genesis 1:1")).toBe(false);
    expect(parent.childNodes.length).toBe(0);
    expect(greekChapter).not.toHaveBeenCalled();
  });

  it("returns false quietly when the chapter is not imported", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const { plugin, parent } = setup({ chapter: null });
    expect(await renderGreekLine(plugin, parent, "Matthew 5:3")).toBe(false);
    expect(parent.childNodes.length).toBe(0);
    expect(err).not.toHaveBeenCalled();
    err.mockRestore();
  });

  it("returns false and logs when the chapter read fails", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const { plugin, parent } = setup();
    plugin.store.greekChapter = vi.fn(async () => { throw new Error("corrupt"); });
    expect(await renderGreekLine(plugin, parent, "Matthew 5:3")).toBe(false);
    expect(parent.childNodes.length).toBe(0);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });

  it("returns false when showGreek is off", async () => {
    const { plugin, parent } = setup({ show: false });
    expect(await renderGreekLine(plugin, parent, "Matthew 5:3")).toBe(false);
    expect(parent.childNodes.length).toBe(0);
  });

  it("says so for an empty verse", async () => {
    const { plugin, parent } = setup();
    expect(await renderGreekLine(plugin, parent, "Matthew 5:4")).toBe(true);
    expect(parent.querySelector(".catena-sp-absent")!.textContent).toBe("Not in NA28");
    expect(parent.querySelector(".catena-greek-word")).toBeNull();
  });

  it("calls the hook on click, and does nothing when it is unset", async () => {
    const { plugin, parent } = setup();
    await renderGreekLine(plugin, parent, "Matthew 5:3");
    const words = parent.querySelectorAll<HTMLElement>(".catena-greek-word");
    expect(() => words[1].click()).not.toThrow();
    const hook = vi.fn();
    greekWordActions.click = hook;
    words[1].click();
    expect(hook).toHaveBeenCalledWith(plugin, { key: "Matthew 5:3", index: 1 });
  });

  it("stacks each word's English gloss under it when the gloss setting is on", async () => {
    const g = (surface: string, gloss: string) => ({ ...w(surface, surface), gloss });
    const { plugin, parent } = setup({ gloss: true, chapter: { "3": [g("Μακάριοι", "Blessed [are]"), g("οἱ", "the"), g("πτωχοὶ", "")] } });
    await renderGreekLine(plugin, parent, "Matthew 5:3");
    const line = parent.querySelector(".catena-greek-line")!;
    expect(line.classList.contains("is-interlinear")).toBe(true);
    const units = Array.from(line.querySelectorAll(".catena-greek-unit"));
    expect(units.map((u) => u.querySelector("a.catena-greek-word")!.textContent)).toEqual(["Μακάριοι", "οἱ", "πτωχοὶ"]);
    expect(units.map((u) => u.querySelector(".catena-greek-gloss")!.textContent)).toEqual(["Blessed [are]", "the", "\u00a0"]);
  });

  it("shows no glosses when the gloss setting is off", async () => {
    const { plugin, parent } = setup();
    await renderGreekLine(plugin, parent, "Matthew 5:3");
    expect(parent.querySelector(".catena-greek-gloss")).toBeNull();
    expect(parent.querySelector(".catena-greek-line")!.classList.contains("is-interlinear")).toBe(false);
  });
});

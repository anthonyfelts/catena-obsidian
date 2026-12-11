// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("obsidian", () => ({ Notice: class {}, MarkdownRenderChild: class {} }));
vi.mock("../src/ui/ReaderView", () => ({ openReader: vi.fn() }));

import { buildToolbar, buildVerseRow } from "../src/ui/studyPage";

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
  P.toggleClass = function (c: string, on: boolean) { this.classList.toggle(c, on); };
  P.setText = function (t: string) { this.textContent = t; };
  P.empty = function () { this.textContent = ""; };
  P.show = function () { this.style.display = ""; };
  P.hide = function () { this.style.display = "none"; };
});

const KEY = "Matthew 5:3";

function setup(opts: { open?: Set<any>; onToggle?: any; lazy?: boolean } = {}) {
  const off = vi.fn();
  const plugin = {
    highlights: { forVerse: () => [], onChange: vi.fn(() => off) },
    settings: { showGreek: false },
    store: { translations: async () => [], versemap: async () => undefined },
  } as any;
  const cites = [{ bookId: "a", ref: { label: "r0", confidence: "named", snippet: "", start: {} } }];
  const data = { cites: new Map([[KEY, cites]]), notes: new Map(), xrefs: new Map(), titles: new Map([["a", "Book A"]]) } as any;
  const parent = document.createElement("div");
  const row = buildVerseRow(plugin, parent, { sourcePath: "p.md", book: "Matthew", chapter: 5, verse: 3, data, ...opts });
  const chips = Array.from(parent.querySelectorAll<HTMLElement>(".catena-sp-chip"));
  const chip = (label: string) => chips.find((c) => c.textContent!.startsWith(label))!;
  return { plugin, off, parent, row, chips, chip };
}

describe("buildVerseRow", () => {
  it("renders chips with counts and marks empty sections", () => {
    const { chips, chip } = setup();
    expect(chips.map((c) => c.textContent)).toEqual(["Highlights 0", "Cited in 1", "Study notes 0", "Cross-references 0", "Compare"]);
    expect(chip("Study notes").classList.contains("is-empty")).toBe(true);
  });

  it("starts sections in `open` expanded", () => {
    const { parent } = setup({ open: new Set(["cites"]) });
    const panels = Array.from(parent.querySelectorAll<HTMLElement>(".catena-sp-panel"));
    expect(panels[1].style.display).toBe("");
    expect(panels[1].querySelectorAll(".catena-sp-cite").length).toBe(1);
    expect(panels[0].style.display).toBe("none");
  });

  it("fires onToggle on click, but not for empty sections", () => {
    const onToggle = vi.fn();
    const { chip } = setup({ onToggle });
    chip("Cited in").click();
    expect(onToggle).toHaveBeenLastCalledWith("cites", true);
    chip("Cited in").click();
    expect(onToggle).toHaveBeenLastCalledWith("cites", false);
    onToggle.mockClear();
    chip("Study notes").click();
    expect(onToggle).not.toHaveBeenCalled();
  });

  it("setAll(true) toggles every non-empty section open", () => {
    const onToggle = vi.fn();
    const { row } = setup({ onToggle });
    row.setAll(true);
    expect(onToggle.mock.calls.map((c) => c[0]).sort()).toEqual(["cites", "compare", "highlights"]);
    expect(onToggle.mock.calls.every((c) => c[1] === true)).toBe(true);
  });

  it("dispose unsubscribes from highlights once", () => {
    const { row, off } = setup();
    row.dispose();
    expect(off).toHaveBeenCalledTimes(1);
  });
});

describe("buildVerseRow lazy subscription", () => {
  it("does not subscribe until start(); dispose unsubscribes once", () => {
    const { plugin, off, row } = setup({ lazy: true });
    expect(plugin.highlights.onChange).not.toHaveBeenCalled();
    row.dispose(); // never loaded: nothing to release
    expect(off).not.toHaveBeenCalled();
    row.start(); // after dispose: stays unsubscribed
    expect(plugin.highlights.onChange).not.toHaveBeenCalled();
  });

  it("start() subscribes once; unload unsubscribes once", () => {
    const { plugin, off, row } = setup({ lazy: true });
    row.start();
    row.start();
    expect(plugin.highlights.onChange).toHaveBeenCalledTimes(1);
    row.dispose();
    row.dispose();
    expect(off).toHaveBeenCalledTimes(1);
  });
});

describe("buildToolbar", () => {
  it("calls back with true/false", () => {
    const fn = vi.fn();
    const bar = buildToolbar(fn);
    const btn = (t: string) => Array.from(bar.querySelectorAll("button")).find((b) => b.textContent === t)!;
    btn("Expand all").click();
    expect(fn).toHaveBeenLastCalledWith(true);
    btn("Collapse all").click();
    expect(fn).toHaveBeenLastCalledWith(false);
  });
});

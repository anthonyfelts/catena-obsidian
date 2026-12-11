// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("obsidian", () => ({ Notice: class {} }));
vi.mock("../src/ui/ReaderView", () => ({ openReader: vi.fn() }));
vi.mock("../src/ui/DictionaryPanel", () => ({ revealDictionaryPanel: vi.fn() }));

import { renderCites } from "../src/ui/verseSections";
import { revealDictionaryPanel } from "../src/ui/DictionaryPanel";
import { verseRowCounts } from "../src/core/studyRows";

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
  P.setText = function (t: string) { this.textContent = t; };
});

describe("renderCites pagination", () => {
  it("shows 20, then 20 more per click, with the remaining count", () => {
    const cites = Array.from({ length: 45 }, (_, i) => ({ bookId: "a", ref: { label: `r${i}`, confidence: "named", snippet: "", start: {} } }));
    const data = { cites: new Map([["Romans 8:28", cites]]), titles: new Map([["a", "Book A"]]) } as any;
    const panel = document.createElement("div");
    renderCites({} as any, panel, data, "Romans 8:28");
    const count = () => panel.querySelectorAll(".catena-sp-cite").length;
    const btn = () => panel.querySelector<HTMLButtonElement>(".catena-sp-more");
    expect(count()).toBe(20);
    expect(btn()!.textContent).toBe("Show more (25)");
    btn()!.click();
    expect(count()).toBe(40);
    expect(btn()!.textContent).toBe("Show more (5)");
    btn()!.click();
    expect(count()).toBe(45);
    expect(btn()).toBeNull();
  });
});

const dc = (i: number) => ({ id: `a${i}`, block: i, start: 1, end: 5, label: `Art ${i}`, snippet: `snip ${i}` });
const bookCite = { bookId: "a", ref: { label: "r0", confidence: "named", snippet: "s", start: {} } };

describe("renderCites dictionary group", () => {
  it("dictionary group after books, with label and snippet", () => {
    const data = { cites: new Map([["Romans 8:28", [bookCite]]]), titles: new Map([["a", "Book A"]]), dict: new Map([["Romans 8:28", [dc(1)]]]), dictTitle: "ABD" } as any;
    const panel = document.createElement("div");
    renderCites({} as any, panel, data, "Romans 8:28");
    const titles = [...panel.querySelectorAll(".catena-sp-group-title")].map((e) => e.textContent);
    expect(titles).toEqual(["Book A", "ABD"]);
    const g = panel.querySelectorAll(".catena-sp-group")[1];
    expect(g.querySelector(".catena-sp-cite-label")!.textContent).toBe("Art 1");
    expect(g.querySelector(".catena-sp-snippet")!.textContent).toBe("snip 1");
  });
  it("falls back to the default title", () => {
    const data = { cites: new Map(), titles: new Map(), dict: new Map([["k", [dc(1)]]]), dictTitle: null } as any;
    const panel = document.createElement("div");
    renderCites({} as any, panel, data, "k");
    expect(panel.querySelector(".catena-sp-group-title")!.textContent).toBe("Anchor Bible Dictionary");
  });
  it("click opens panel at block/start/end", async () => {
    const plugin = {} as any;
    const data = { cites: new Map(), titles: new Map(), dict: new Map([["k", [dc(3)]]]), dictTitle: null } as any;
    const panel = document.createElement("div");
    renderCites(plugin, panel, data, "k");
    panel.querySelector<HTMLElement>(".catena-sp-cite-label")!.click();
    await vi.waitFor(() => expect(revealDictionaryPanel).toHaveBeenCalled());
    expect(revealDictionaryPanel).toHaveBeenCalledWith(plugin, { id: "a3", block: 3, start: 1, end: 5 });
  });
  it("section count includes dictionary cites", () => {
    const n = verseRowCounts("k", { highlights: () => [], cites: new Map([["k", [1, 2]]]), dict: new Map([["k", [1, 2, 3]]]), notes: {}, xrefs: {} });
    expect(n.cites).toBe(5);
  });
  it("no dictionary → books only, identical DOM", () => {
    const base = { cites: new Map([["k", [bookCite]]]), titles: new Map([["a", "Book A"]]) } as any;
    const a = document.createElement("div");
    const b = document.createElement("div");
    renderCites({} as any, a, base, "k");
    renderCites({} as any, b, { ...base, dict: new Map(), dictTitle: "ABD" }, "k");
    expect(b.innerHTML).toBe(a.innerHTML);
    expect(a.querySelectorAll(".catena-sp-group").length).toBe(1);
  });
  it("paging applies to dictionary group", () => {
    const data = { cites: new Map(), titles: new Map(), dict: new Map([["k", Array.from({ length: 45 }, (_, i) => dc(i))]]), dictTitle: null } as any;
    const panel = document.createElement("div");
    renderCites({} as any, panel, data, "k");
    const count = () => panel.querySelectorAll(".catena-sp-cite").length;
    expect(count()).toBe(20);
    const btn = () => panel.querySelector<HTMLButtonElement>(".catena-sp-more");
    expect(btn()!.textContent).toBe("Show more (25)");
    btn()!.click();
    expect(count()).toBe(40);
    btn()!.click();
    expect(count()).toBe(45);
    expect(btn()).toBeNull();
  });
});

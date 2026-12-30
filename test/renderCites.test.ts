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

const dc = (i: number, dict = "abd") => ({ dict, id: `a${i}`, block: i, start: 1, end: 5, label: `Art ${i}`, snippet: `snip ${i}` });
const bookCite = { bookId: "a", ref: { label: "r0", confidence: "named", snippet: "s", start: {} } };

describe("renderCites dictionary group", () => {
  it("dictionary group after books, with label and snippet", () => {
    const data = { cites: new Map([["Romans 8:28", [bookCite]]]), titles: new Map([["a", "Book A"]]), dict: new Map([["Romans 8:28", [dc(1)]]]) } as any;
    const panel = document.createElement("div");
    renderCites({} as any, panel, data, "Romans 8:28");
    const titles = [...panel.querySelectorAll(".catena-sp-group-title")].map((e) => e.textContent);
    expect(titles).toEqual(["Book A", "Anchor Bible Dictionary"]);
    const g = panel.querySelectorAll(".catena-sp-group")[1];
    expect(g.querySelector(".catena-sp-cite-label")!.textContent).toBe("Art 1");
    expect(g.querySelector(".catena-sp-snippet")!.textContent).toBe("snip 1");
  });
  it("gives each dictionary its own group", () => {
    const data = { cites: new Map(), titles: new Map(), dict: new Map([["k", [dc(1), dc(2, "tyndale"), dc(3, "tyndale")]]]) } as any;
    const panel = document.createElement("div");
    renderCites({} as any, panel, data, "k");
    expect([...panel.querySelectorAll(".catena-sp-group-head")].map((e) => e.textContent)).toEqual(["Anchor Bible Dictionary(1)", "Tyndale Open Bible Dictionary(2)"]);
  });
  it("click opens panel at block/start/end", async () => {
    const plugin = {} as any;
    const data = { cites: new Map(), titles: new Map(), dict: new Map([["k", [dc(3)]]]) } as any;
    const panel = document.createElement("div");
    renderCites(plugin, panel, data, "k");
    panel.querySelector<HTMLElement>(".catena-sp-cite-label")!.click();
    await vi.waitFor(() => expect(revealDictionaryPanel).toHaveBeenCalled());
    expect(revealDictionaryPanel).toHaveBeenCalledWith(plugin, { dict: "abd", id: "a3", block: 3, start: 1, end: 5 });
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
    renderCites({} as any, b, { ...base, dict: new Map() }, "k");
    expect(b.innerHTML).toBe(a.innerHTML);
    expect(a.querySelectorAll(".catena-sp-group").length).toBe(1);
  });
  it("paging applies to dictionary group", () => {
    const data = { cites: new Map(), titles: new Map(), dict: new Map([["k", Array.from({ length: 45 }, (_, i) => dc(i))]]) } as any;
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

describe("renderCites collapsible sources", () => {
  const twoSources = () => ({
    cites: new Map([["k", Array.from({ length: 3 }, (_, i) => ({ bookId: "a", ref: { label: `r${i}`, confidence: "named", snippet: "", start: {} } }))]]),
    titles: new Map([["a", "Book A"]]),
    dict: new Map([["k", [dc(1), dc(2)]]]),
  }) as any;
  const pluginWith = (collapsed: string[]) => ({ settings: { collapsedSources: collapsed }, saveSettings: vi.fn(async () => {}) }) as any;
  const groups = (panel: HTMLElement) => [...panel.querySelectorAll<HTMLElement>(".catena-sp-group")];

  it("every group shows its count and starts expanded", () => {
    const panel = document.createElement("div");
    renderCites(pluginWith([]), panel, twoSources(), "k");
    expect(groups(panel).map((g) => g.querySelector(".catena-sp-group-count")!.textContent)).toEqual(["(3)", "(2)"]);
    expect(groups(panel).map((g) => g.classList.contains("is-collapsed"))).toEqual([false, false]);
    expect(panel.querySelectorAll(".catena-sp-cite").length).toBe(5);
  });

  it("a remembered source renders collapsed with no items", () => {
    const panel = document.createElement("div");
    renderCites(pluginWith(["dictionary"]), panel, twoSources(), "k");
    const [book, dict] = groups(panel);
    expect(book.classList.contains("is-collapsed")).toBe(false);
    expect(dict.classList.contains("is-collapsed")).toBe(true);
    expect(dict.querySelector(".catena-sp-group-head")!.getAttribute("aria-expanded")).toBe("false");
    expect(dict.querySelectorAll(".catena-sp-cite").length).toBe(0);
    expect(book.querySelectorAll(".catena-sp-cite").length).toBe(3);
  });

  it("clicking a header collapses it and remembers the source", () => {
    const plugin = pluginWith([]);
    const panel = document.createElement("div");
    renderCites(plugin, panel, twoSources(), "k");
    const book = groups(panel)[0];
    book.querySelector<HTMLElement>(".catena-sp-group-head")!.click();
    expect(book.classList.contains("is-collapsed")).toBe(true);
    expect(book.querySelector<HTMLElement>(".catena-sp-group-body")!.hidden).toBe(true);
    expect(plugin.settings.collapsedSources).toEqual(["book:a"]);
    expect(plugin.saveSettings).toHaveBeenCalledTimes(1);
    const next = document.createElement("div");
    renderCites(plugin, next, twoSources(), "k");
    expect(groups(next)[0].classList.contains("is-collapsed")).toBe(true);
  });

  it("expanding a collapsed source draws its first page and forgets it", () => {
    const plugin = pluginWith(["dictionary", "book:other"]);
    const data = twoSources();
    data.dict = new Map([["k", Array.from({ length: 25 }, (_, i) => dc(i))]]);
    const panel = document.createElement("div");
    renderCites(plugin, panel, data, "k");
    const dict = groups(panel)[1];
    dict.querySelector<HTMLElement>(".catena-sp-group-head")!.click();
    expect(dict.classList.contains("is-collapsed")).toBe(false);
    expect(dict.querySelectorAll(".catena-sp-cite").length).toBe(20);
    expect(dict.querySelector(".catena-sp-more")!.textContent).toBe("Show more (5)");
    expect(plugin.settings.collapsedSources).toEqual(["book:other"]);
    dict.querySelector<HTMLElement>(".catena-sp-group-head")!.click();
    dict.querySelector<HTMLElement>(".catena-sp-group-head")!.click();
    expect(dict.querySelectorAll(".catena-sp-cite").length).toBe(20);
  });

  it("Enter and Space on the header toggle it", () => {
    const panel = document.createElement("div");
    renderCites(pluginWith([]), panel, twoSources(), "k");
    const head = groups(panel)[0].querySelector<HTMLElement>(".catena-sp-group-head")!;
    expect(head.getAttribute("role")).toBe("button");
    expect(head.getAttribute("tabindex")).toBe("0");
    head.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(head.getAttribute("aria-expanded")).toBe("false");
    head.dispatchEvent(new KeyboardEvent("keydown", { key: " " }));
    expect(head.getAttribute("aria-expanded")).toBe("true");
  });

  it("works without settings (nothing collapsed, toggling still works)", () => {
    const panel = document.createElement("div");
    renderCites({} as any, panel, twoSources(), "k");
    const head = groups(panel)[0].querySelector<HTMLElement>(".catena-sp-group-head")!;
    head.click();
    expect(groups(panel)[0].classList.contains("is-collapsed")).toBe(true);
  });
});

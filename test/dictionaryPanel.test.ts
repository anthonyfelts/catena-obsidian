// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("obsidian", () => ({
  ItemView: class { contentEl = document.createElement("div"); constructor(public leaf: unknown) {} },
  WorkspaceLeaf: class {}, Modal: class {}, Platform: { isDesktopApp: true }, Notice: class {}, MarkdownRenderChild: class {},
}));
import { DictionaryPanel, dictActions } from "../src/ui/DictionaryPanel";

beforeAll(() => {
  const P = HTMLElement.prototype as any;
  P.createEl = function (tag: string, o: { text?: string; cls?: string; attr?: Record<string, string>; type?: string } = {}) {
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
  P.empty = function () { this.replaceChildren(); };
  P.appendText = function (t: string) { this.appendChild(document.createTextNode(t)); };
});
afterEach(() => { delete dictActions.verse; });

const info = (title: string, shard = "a", extra: object = {}) => ({ title, category: "PERSON", number: "1", authors: ["A. Writer", "B. Writer"], shard, stub: false, ...extra });
const ART: Record<string, any> = {
  apollos: {
    title: "APOLLOS", category: "PERSON", authors: ["A. Writer", "B. Writer"],
    outline: ["A. Name", "B. Career"],
    blocks: [
      { type: "h", text: "A. Name", level: 1 },
      { type: "p", text: "See also Priscilla and Aquila. He is in Gen 1:1 ok.", refs: [{ start: 40, end: 47, label: "Gen 1:1", target: { book: "Genesis", chapter: 1, verse: 1 } }] },
      { type: "h", text: "B. Career", level: 2 },
      { type: "p", text: "Later life." },
    ],
    bibliography: ["Ref one", "Ref two"], stub: false, parts: [],
  },
  priscilla: { title: "PRISCILLA", category: "PERSON", authors: [], outline: [], blocks: [{ type: "p", text: "Priscilla text." }], bibliography: [], stub: false, parts: [] },
  mary1: { title: "MARY 1", category: "PERSON", authors: [], outline: [], blocks: [{ type: "p", text: "x".repeat(200) }], bibliography: [], stub: false, parts: [] },
  mary2: { title: "MARY 2", category: "PERSON", authors: [], outline: [], blocks: [{ type: "p", text: "Second Mary." }], bibliography: [], stub: false, parts: [] },
  zion: { title: "ZION", category: "PLACE", authors: [], outline: [], blocks: [{ type: "p", text: "Zion text." }], bibliography: [], stub: false, parts: [] },
  bethel: { title: "BETHEL", category: "PLACE", authors: [], outline: [], blocks: [{ type: "p", text: "Bethel text." }], bibliography: [], stub: false, parts: [] },
  mehuman: { title: "MEHUMAN", category: "PERSON", authors: [], outline: [], blocks: [{ type: "p", text: "Mehuman text." }], bibliography: [], stub: false, parts: [] },
  seer: {
    title: "SEER", category: null, authors: [], outline: [], bibliography: [], stub: false, parts: [],
    blocks: [
      { type: "p", text: "See also MEHUMAN (PERSON). Later (see BETHEL) and See ZION for details. See ZION (PLACE); BETHEL (PLACE)." },
      { type: "p", text: "See Boling and Wright Joshua AB and See NOWHERE (PLACE)." },
      { type: "p", text: "See MEHUMAN (PERSON) Gen 1:1 x.", refs: [{ start: 22, end: 29, label: "Gen 1:1", target: { book: "Genesis", chapter: 1, verse: 1 } }] },
    ],
  },
  isaiah: {
    title: "Isaiah, Book of", category: null, authors: [], outline: [], bibliography: [], stub: false, parts: ["First Isaiah", "Second Isaiah"],
    blocks: [
      { type: "p", text: "Intro." },
      { type: "h", text: "First Isaiah", level: 1 }, { type: "p", text: "One." },
      { type: "h", text: "Second Isaiah", level: 1 }, { type: "p", text: "Two." },
    ],
  },
  tabled: {
    title: "TABLED", category: null, authors: [], outline: [], bibliography: [], stub: false, parts: [],
    blocks: [
      { type: "p", text: "Intro." },
      { type: "table", text: "Table 1. The Kings", rows: [["Name", "Years"], ["Saul", "40"], ["David", "40", "extra"]] },
      { type: "p", text: "After." },
    ],
  },
  stub: { title: "STUBBY", category: null, authors: [], outline: [], blocks: [], bibliography: [], stub: true, parts: [] },
};
const TYNDALE: Record<string, any> = {
  aaron: { title: "Aaron", category: null, authors: [], outline: [], bibliography: [], stub: false, parts: [],
    blocks: [{ type: "p", text: "See also Zion, City of; See Zion.", links: [{ start: 9, end: 22, id: "zion-t" }] }] },
  "zion-t": { title: "Zion", category: null, authors: [], outline: [], blocks: [{ type: "p", text: "Tyndale on Zion." }], bibliography: [], stub: false, parts: [] },
};
const TYNDALE_INDEX = {
  articles: { aaron: info("Aaron", "a", { category: null, number: null }), "zion-t": info("Zion", "a", { category: null, number: null }) },
  keys: { aaron: ["aaron"], zion: ["zion-t"] }, redirects: {}, parts: {},
};
function setup(opts: { two?: boolean; noData?: boolean; delay?: Record<string, number> } = {}) {
  const index = {
    articles: {
      apollos: info("APOLLOS"), priscilla: info("PRISCILLA"), mary1: info("MARY 1"), mary2: info("MARY 2", "a", { number: "2" }), stub: info("STUBBY", "a", { stub: true, category: null }),
      zion: info("ZION"), bethel: info("BETHEL"), mehuman: info("MEHUMAN"), seer: info("SEER"), tabled: info("TABLED"), isaiah: info("Isaiah, Book of", "a", { category: null }),
    },
    keys: { apollos: ["apollos"], priscilla: ["priscilla"], "priscilla and aquila": ["priscilla"], mary: ["mary1", "mary2"], stubby: ["stub"], marcus: ["mary1"],
      zion: ["zion"], bethel: ["bethel"], mehuman: ["mehuman"], seer: ["seer"],
      "isaiah book of": ["isaiah"], "first isaiah": ["isaiah"], "isaiah book of first isaiah": ["isaiah"], "second isaiah": ["isaiah"], "isaiah book of second isaiah": ["isaiah"] },
    redirects: {}, parts: { isaiah: ["First Isaiah", "Second Isaiah"] },
  };
  const store = {
    dictIndex: async (d: string) => (opts.noData ? null : d === "abd" ? index : opts.two ? TYNDALE_INDEX : null),
    dictShard: async (d: string, s: string) => { if (d === "tyndale") return TYNDALE; if (opts.delay?.[s]) await new Promise((r) => setTimeout(r, opts.delay![s])); return ART; },
  };
  const plugin = { store, app: {} } as any;
  const panel = new DictionaryPanel({} as any, plugin);
  return { panel, plugin, el: (panel as any).contentEl as HTMLElement };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("two dictionaries", () => {
  it("shows the first one's article, with a link to the same article in the other", async () => {
    const { panel, el } = setup({ two: true });
    await panel.showLookup("Zion");
    expect(el.textContent).toContain("Zion text.");
    const also = el.querySelector<HTMLElement>(".catena-dict-source a")!;
    expect(also.textContent).toBe("Also in Tyndale Open Bible Dictionary");
    also.click();
    await flush(); await flush();
    expect(el.textContent).toContain("Tyndale on Zion.");
    expect(el.querySelector(".catena-wp-footer")!.textContent).toContain("CC BY-SA 4.0");
    expect(el.querySelector(".catena-dict-source a")!.textContent).toBe("Also in Anchor Bible Dictionary");
  });
  it("finds what only the second one has, and follows its own links", async () => {
    const { panel, el } = setup({ two: true });
    await panel.showLookup("Aaron");
    const links = [...el.querySelectorAll<HTMLElement>("p a")];
    expect(links.map((a) => a.textContent)).toEqual(["Zion, City of"]); // no guessed "See" links
    links[0].click();
    await flush(); await flush();
    expect(el.textContent).toContain("Tyndale on Zion.");
  });
  it("suggests a shared title once", async () => {
    const { panel, el } = setup({ two: true });
    await panel.showLookup("Zi");
    expect([...el.querySelectorAll(".catena-dict-suggestion")].map((a) => a.textContent)).toEqual(["ZION"]);
  });
  it("shows the dictionary first that the user chose, and copes with its removal", async () => {
    const { panel, plugin, el } = setup({ two: true });
    plugin.settings = { dictionaryOrder: ["tyndale"] };
    await panel.showLookup("Zion");
    expect(el.textContent).toContain("Tyndale on Zion.");
    const index = plugin.store.dictIndex;
    plugin.store.dictIndex = async (d: string) => (d === "tyndale" ? null : index(d));
    await panel.refresh();
    expect(el.textContent).toContain("Type a term and press Enter");
  });
  it("shows no switch when there is only one", async () => {
    const { panel, el } = setup();
    await panel.showLookup("Zion");
    expect(el.querySelector(".catena-dict-source")).toBeNull();
  });
});

describe("DictionaryPanel", () => {
  it("renders title, authors, outline, blocks, collapsed bibliography, footer", async () => {
    const { panel, el } = setup();
    await panel.showArticle({ dict: "abd", id: "apollos" });
    expect(el.querySelector("input")).not.toBeNull();
    const t = el.textContent!;
    expect(t).toContain("APOLLOS");
    expect(t).toContain("(PERSON)");
    expect(t).toContain("A. Writer; B. Writer");
    expect(el.querySelectorAll(".catena-dict-outline a").length).toBe(2);
    expect(el.querySelector("h4")?.textContent).toBe("A. Name");
    expect(el.querySelector("h5")?.textContent).toBe("B. Career");
    expect(el.querySelectorAll("p").length).toBe(2);
    const d = el.querySelector("details")!;
    expect(d.open).toBe(false);
    expect(d.querySelector("summary")?.textContent).toBe("Bibliography (2)");
    expect(d.querySelectorAll("div").length).toBe(2);
    expect(t).toContain("The Anchor Bible Dictionary, ed. David Noel Freedman (Doubleday, 1992)");
  });
  it("ref link calls dictActions.verse with \"Genesis 1:1\"", async () => {
    const { panel, el, plugin } = setup();
    const verse = vi.fn();
    dictActions.verse = verse;
    await panel.showArticle({ dict: "abd", id: "apollos" });
    const a = el.querySelector("a.catena-dict-ref") as HTMLElement;
    expect(a.textContent).toBe("Gen 1:1");
    a.click();
    expect(verse).toHaveBeenCalledWith(plugin, "Genesis 1:1");
  });
  it("See link runs lookup and shows target", async () => {
    const { panel, el } = setup();
    await panel.showArticle({ dict: "abd", id: "apollos" });
    const a = el.querySelector("a.catena-dict-see") as HTMLElement;
    expect(a.textContent).toBe("See also Priscilla and Aquila");
    a.click();
    await flush();
    expect(el.querySelector("h3, .catena-dict-title")?.textContent).toContain("PRISCILLA");
  });
  it("See links: real shapes link only when they resolve, text stays plain otherwise", async () => {
    const { panel, el } = setup();
    await panel.showArticle({ dict: "abd", id: "seer" });
    const links = [...el.querySelectorAll("a.catena-dict-see")].map((a) => a.textContent);
    expect(links).toEqual(["See also MEHUMAN (PERSON)", "see BETHEL", "See ZION", "See ZION (PLACE)", "BETHEL (PLACE)", "See MEHUMAN (PERSON)"]);
    const ps = el.querySelectorAll("p");
    expect(ps[0].textContent).toBe(ART.seer.blocks[0].text);
    expect(ps[1].querySelector("a")).toBeNull();
    expect(ps[1].textContent).toBe(ART.seer.blocks[1].text);
    // the ref wins over the overlapping See span
    expect(ps[2].querySelectorAll("a.catena-dict-ref").length).toBe(1);
  });
  it("See link click looks up the term without its category", async () => {
    const { panel, el } = setup();
    await panel.showArticle({ dict: "abd", id: "seer" });
    (el.querySelector("a.catena-dict-see") as HTMLElement).click();
    await flush();
    expect(el.querySelector(".catena-dict-title")?.textContent).toContain("MEHUMAN");
  });
  it("part lookup opens the parent scrolled to the part, without a flash", async () => {
    const { panel, el } = setup();
    const scroll = vi.fn();
    (Element.prototype as any).scrollIntoView = scroll;
    for (const q of ["First Isaiah", "Isaiah, Book of: Second Isaiah"]) {
      scroll.mockClear();
      await panel.showLookup(q);
      expect(el.querySelector(".catena-dict-title")?.textContent).toContain("Isaiah, Book of");
      expect(scroll).toHaveBeenCalledTimes(1);
      const want = q.endsWith("Second Isaiah") ? "Second Isaiah" : "First Isaiah";
      expect(scroll.mock.contexts[0]).toBe([...el.querySelectorAll("h4")].find((h) => h.textContent === want));
      expect(el.querySelector("mark.catena-dict-flash")).toBeNull();
    }
    scroll.mockClear();
    await panel.showLookup("Isaiah, Book of");  // the article's own key does not scroll
    expect(scroll).not.toHaveBeenCalled();
    delete (Element.prototype as any).scrollIntoView;
  });
  it("table block renders folded under its caption with one cell per column", async () => {
    const { panel, el } = setup();
    await panel.showArticle({ dict: "abd", id: "tabled" });
    const d = el.querySelector("details.catena-dict-table") as HTMLDetailsElement;
    expect(d.open).toBe(false);
    expect(d.querySelector("summary")!.textContent).toBe("Table 1. The Kings");
    const rows = Array.from(d.querySelectorAll("tr")).map((tr) => Array.from(tr.querySelectorAll("td")).map((c) => c.textContent));
    expect(rows).toEqual([["Name", "Years"], ["Saul", "40"], ["David", "40", "extra"]]);
    expect(Array.from(el.querySelectorAll(".catena-dict-body > p")).map((x) => x.textContent)).toEqual(["Intro.", "After."]);
  });

  it("back returns to previous article", async () => {
    const { panel, el } = setup();
    await panel.showArticle({ dict: "abd", id: "apollos" });
    expect(el.querySelector(".catena-dict-back")).toBeNull();
    await panel.showArticle({ dict: "abd", id: "priscilla" });
    (el.querySelector(".catena-dict-back") as HTMLElement).click();
    await flush();
    expect(el.textContent).toContain("APOLLOS");
    expect(el.querySelector(".catena-dict-back")).toBeNull();
  });
  it("candidates list then click opens article", async () => {
    const { panel, el } = setup();
    await panel.showLookup("Mary");
    const rows = [...el.querySelectorAll(".catena-dict-candidate")] as HTMLElement[];
    expect(rows.length).toBe(2);
    expect(rows[0].textContent).toContain("MARY 1");
    expect(rows[0].textContent).toContain("(PERSON)");
    expect(rows[0].textContent).toContain("x".repeat(120));
    expect(rows[0].textContent).not.toContain("x".repeat(121));
    rows[1].click();
    await flush();
    expect(el.textContent).toContain("Second Mary.");
    (el.querySelector(".catena-dict-back") as HTMLElement).click();
    await flush();
    expect(el.querySelectorAll(".catena-dict-candidate").length).toBe(2);
  });
  it("none shows suggestions", async () => {
    const { panel, el } = setup();
    await panel.showLookup("Marc");
    expect(el.textContent).toContain("No article for 'Marc'");
    const s = el.querySelectorAll("a.catena-dict-suggestion");
    expect(s.length).toBe(1);
    expect(s[0].textContent).toBe("MARY 1");
    (s[0] as HTMLElement).click();
    await flush();
    expect(el.textContent).toContain("xxxx");
  });
  it("stub shows \"Article text not found in this copy\"", async () => {
    const { panel, el } = setup();
    await panel.showArticle({ dict: "abd", id: "stub" });
    expect(el.textContent).toContain("STUBBY");
    expect(el.textContent).toContain("Article text not found in this copy");
  });
  it("scroll target wraps exact text in mark.catena-dict-flash", async () => {
    const { panel, el } = setup();
    const scroll = vi.fn();
    (Element.prototype as any).scrollIntoView = scroll;
    await panel.showArticle({ dict: "abd", id: "apollos", block: 1, start: 40, end: 47 });
    const m = el.querySelectorAll("mark.catena-dict-flash");
    expect([...m].map((x) => x.textContent).join("")).toBe("Gen 1:1");
    expect(scroll).toHaveBeenCalled();
    expect(el.querySelectorAll("p")[0].textContent).toBe(ART.apollos.blocks[1].text);
    await panel.showArticle({ dict: "abd", id: "apollos", block: 3, start: 6, end: 10 });
    expect(el.querySelector("mark.catena-dict-flash")?.textContent).toBe("life");
    delete (Element.prototype as any).scrollIntoView;
  });
  it("offers the free dictionary when there is none", async () => {
    const { panel, el, plugin } = setup({ noData: true });
    plugin.addDictionary = vi.fn();
    await panel.showLookup("x");
    const add = el.querySelector("button")!;
    expect(add.textContent).toBe("Add the Tyndale Open Bible Dictionary (free)");
    add.click();
    expect(plugin.addDictionary).toHaveBeenCalledWith("tyndale", expect.any(Function));
  });
  it("never uses innerHTML", async () => {
    const setter = vi.fn();
    const orig = Object.getOwnPropertyDescriptor(Element.prototype, "innerHTML")!;
    Object.defineProperty(Element.prototype, "innerHTML", { configurable: true, get: orig.get, set: setter });
    const ins = vi.spyOn(Element.prototype, "insertAdjacentHTML");
    try {
      const { panel } = setup();
      await panel.showArticle({ dict: "abd", id: "apollos", block: 1, start: 0, end: 5 });
      await panel.showLookup("Mary");
      await panel.showLookup("zzz");
      expect(setter).not.toHaveBeenCalled();
      expect(ins).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(Element.prototype, "innerHTML", orig);
      ins.mockRestore();
    }
  });
  it("stale render does not overwrite", async () => {
    const { panel, el } = setup();
    const store = (panel as any).plugin.store;
    const orig = store.dictShard;
    let n = 0;
    store.dictShard = async (s: string) => { if (n++ === 0) await new Promise((r) => setTimeout(r, 30)); return orig(s); };
    const first = panel.showArticle({ dict: "abd", id: "apollos" });
    const second = panel.showArticle({ dict: "abd", id: "priscilla" });
    await Promise.all([first, second]);
    expect(el.textContent).toContain("PRISCILLA");
    expect(el.textContent).not.toContain("Later life.");
  });
});

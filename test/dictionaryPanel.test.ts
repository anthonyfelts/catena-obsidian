// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("obsidian", () => ({
  ItemView: class { contentEl = document.createElement("div"); constructor(public leaf: unknown) {} },
  WorkspaceLeaf: class {}, Notice: class {}, MarkdownRenderChild: class {},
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
  stub: { title: "STUBBY", category: null, authors: [], outline: [], blocks: [], bibliography: [], stub: true, parts: [] },
};
function setup(opts: { noData?: boolean; delay?: Record<string, number> } = {}) {
  const index = {
    articles: {
      apollos: info("APOLLOS"), priscilla: info("PRISCILLA"), mary1: info("MARY 1"), mary2: info("MARY 2", "a", { number: "2" }), stub: info("STUBBY", "a", { stub: true, category: null }),
    },
    keys: { apollos: ["apollos"], priscilla: ["priscilla"], "priscilla and aquila": ["priscilla"], mary: ["mary1", "mary2"], stubby: ["stub"], marcus: ["mary1"] },
    redirects: {}, parts: {},
  };
  const store = {
    dictIndex: async () => (opts.noData ? null : index),
    dictShard: async (s: string) => { if (opts.delay?.[s]) await new Promise((r) => setTimeout(r, opts.delay![s])); return ART; },
  };
  const plugin = { store, app: {} } as any;
  const panel = new DictionaryPanel({} as any, plugin);
  return { panel, plugin, el: (panel as any).contentEl as HTMLElement };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("DictionaryPanel", () => {
  it("renders title, authors, outline, blocks, collapsed bibliography, footer", async () => {
    const { panel, el } = setup();
    await panel.showArticle({ id: "apollos" });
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
    await panel.showArticle({ id: "apollos" });
    const a = el.querySelector("a.catena-dict-ref") as HTMLElement;
    expect(a.textContent).toBe("Gen 1:1");
    a.click();
    expect(verse).toHaveBeenCalledWith(plugin, "Genesis 1:1");
  });
  it("See link runs lookup and shows target", async () => {
    const { panel, el } = setup();
    await panel.showArticle({ id: "apollos" });
    const a = el.querySelector("a.catena-dict-see") as HTMLElement;
    expect(a.textContent).toBe("See also Priscilla and Aquila");
    a.click();
    await flush();
    expect(el.querySelector("h3, .catena-dict-title")?.textContent).toContain("PRISCILLA");
  });
  it("back returns to previous article", async () => {
    const { panel, el } = setup();
    await panel.showArticle({ id: "apollos" });
    expect(el.querySelector(".catena-dict-back")).toBeNull();
    await panel.showArticle({ id: "priscilla" });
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
    await panel.showArticle({ id: "stub" });
    expect(el.textContent).toContain("STUBBY");
    expect(el.textContent).toContain("Article text not found in this copy");
  });
  it("scroll target wraps exact text in mark.catena-dict-flash", async () => {
    const { panel, el } = setup();
    const scroll = vi.fn();
    (Element.prototype as any).scrollIntoView = scroll;
    await panel.showArticle({ id: "apollos", block: 1, start: 40, end: 47 });
    const m = el.querySelectorAll("mark.catena-dict-flash");
    expect([...m].map((x) => x.textContent).join("")).toBe("Gen 1:1");
    expect(scroll).toHaveBeenCalled();
    expect(el.querySelectorAll("p")[0].textContent).toBe(ART.apollos.blocks[1].text);
    await panel.showArticle({ id: "apollos", block: 3, start: 6, end: 10 });
    expect(el.querySelector("mark.catena-dict-flash")?.textContent).toBe("life");
    delete (Element.prototype as any).scrollIntoView;
  });
  it("no data shows import hint", async () => {
    const { panel, el } = setup({ noData: true });
    await panel.showLookup("x");
    expect(el.textContent).toContain("No Bible dictionary imported");
    expect(el.textContent).toContain('import-dictionary "../library/dictionaries/<file>.pdf" --id abd --title "Anchor Bible Dictionary"');
  });
  it("never uses innerHTML", async () => {
    const setter = vi.fn();
    const orig = Object.getOwnPropertyDescriptor(Element.prototype, "innerHTML")!;
    Object.defineProperty(Element.prototype, "innerHTML", { configurable: true, get: orig.get, set: setter });
    const ins = vi.spyOn(Element.prototype, "insertAdjacentHTML");
    try {
      const { panel } = setup();
      await panel.showArticle({ id: "apollos", block: 1, start: 0, end: 5 });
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
    const first = panel.showArticle({ id: "apollos" });
    const second = panel.showArticle({ id: "priscilla" });
    await Promise.all([first, second]);
    expect(el.textContent).toContain("PRISCILLA");
    expect(el.textContent).not.toContain("Later life.");
  });
});

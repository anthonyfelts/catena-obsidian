// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("obsidian", () => ({
  ItemView: class { contentEl = document.createElement("div"); constructor(public leaf: unknown) {} },
  WorkspaceLeaf: class {}, Notice: class {}, MarkdownRenderChild: class {},
}));
vi.mock("../src/ui/bibleNav", () => ({ openStudyPage: vi.fn(async () => true) }));
import { WordPanel } from "../src/ui/WordPanel";
import { openStudyPage } from "../src/ui/bibleNav";
import { normalize } from "../src/core/greek";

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
  P.removeClass = function (c: string) { this.classList.remove(c); };
  P.toggleClass = function (c: string, on: boolean) { this.classList.toggle(c, on); };
  P.empty = function () { this.replaceChildren(); };
  P.appendText = function (t: string) { this.appendChild(document.createTextNode(t)); };
});

const w = (surface: string, lemma: string, morph = "N-NSM") => ({ surface, translit: "", clean: surface, lemma, strongs: "G4434", morph, gloss: "poor" });
const CHAPTER = { "3": [w("Μακάριοι", "μακάριος", "A-NPM"), w("οἱ", "ὁ", "T-NPM"), w("πτωχοὶ", "πτωχός", "A-NPM")] };
const lem = (lemma: string, count: number, occ: [string, number][]) => ({ lemma, gloss: "poor, lowly", strongs: ["G4434"], count, occ });

function setup(over: { chapter?: unknown; bdag?: boolean; count?: number } = {}) {
  const key = normalize("πτωχός"), key2 = normalize("μακάριος");
  const lemmas: Record<string, unknown> = {
    [key]: lem("πτωχός", over.count ?? 3, [["Matthew 5:3", 2], ["Luke 6:20", 0], ["Luke 7:22", 0]]),
    [key2]: lem("μακάριος", 1, [["Matthew 5:3", 0]]),
  };
  const bdag = { [normalize("πτωχός")]: [{ headword: "πτωχός, ή, όν", html: '<div><span class="catena-bdag-hw">πτωχός, ή, όν</span> BDAGBODY</div>' }] };
  const store = {
    greekChapter: async (b: string, c: number) => (over.chapter !== undefined ? over.chapter : b === "Matthew" && c === 5 ? CHAPTER : b === "Luke" ? { "20": [w("x", "πτωχός")], "22": [w("y", "z"), w("q", "πτωχός")] } : null),
    lemmaShard: async () => lemmas,
    bdagIndex: async () => (over.bdag === false ? null : { bare: { μακαριοσ: [normalize("μακάριος")], πτωχοσ: [normalize("πτωχός")] }, tagnt: {} }),
    bdagShard: async () => bdag,
    translations: async () => [{ id: "nasb", label: "NASB" }],
    verse: async () => ({ text: "Blessed are the poor", start: {}, end: {}, heading: null }),
  };
  const plugin = { settings: { showGreek: true }, store, app: {} } as any;
  const panel = new WordPanel({} as any, plugin);
  return { panel, el: (panel as any).contentEl as HTMLElement };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("WordPanel", () => {
  it("shows header, BDAG, other uses and footer", async () => {
    const { panel, el } = setup();
    await panel.setWord({ key: "Matthew 5:3", index: 2 });
    const t = el.textContent!;
    expect(t).toContain("πτωχός");
    expect(t).toContain("Adjective, nominative plural masculine");
    expect(el.querySelector(".catena-wp-code")?.textContent).toContain("A-NPM");
    expect(t).toContain("πτωχός, ή, όν");
    expect(t).toContain("BDAGBODY");
    expect(t).toContain("Other uses (3)");
    expect(t).toContain("Greek data: STEP Bible (stepbible.org), CC BY 4.0");
  });
  it("shows candidates when no exact entry", async () => {
    const { panel, el } = setup();
    await panel.setWord({ key: "Matthew 5:3", index: 0 });
    // μακάριος is in bare index, so give a lemma that has candidates but no entries
    const idx = await (panel as any).plugin.store.bdagIndex();
    idx.bare = { πτωχοσ: [normalize("πτωχός")], μακαριοσ: ["μακαριοσ-x", "μακαριοσ-y"] };
    (panel as any).plugin.store.bdagIndex = async () => idx;
    await panel.setWord({ key: "Matthew 5:3", index: 0 });
    expect(el.textContent).toContain("No exact BDAG entry");
    const links = [...el.querySelectorAll("a.catena-wp-candidate")];
    expect(links.map((a) => a.textContent)).toEqual(["μακαριοσ-x", "μακαριοσ-y"]);
  });
  it("collapses everything for common words", async () => {
    const { panel, el } = setup({ count: 600 });
    await panel.setWord({ key: "Matthew 5:3", index: 2 });
    expect(el.textContent).toContain("Common word — expand a book to list its verses.");
    expect(el.querySelectorAll("details[open]").length).toBe(0);
  });
  it("expands first book otherwise and lists occurrences; key click opens study page", async () => {
    const { panel, el } = setup();
    await panel.setWord({ key: "Matthew 5:3", index: 2 });
    const open = el.querySelectorAll("details[open]");
    expect(open.length).toBe(1);
    await flush();
    expect(open[0].textContent).toContain("Matthew (1)");
    expect(open[0].textContent).toContain("Blessed are the poor");
    (open[0].querySelector("a.catena-wp-key") as HTMLElement).click();
    expect(openStudyPage).toHaveBeenCalledWith({}, "Matthew", 5, 3);
  });
  it("back returns to the first word", async () => {
    const { panel, el } = setup();
    await panel.setWord({ key: "Matthew 5:3", index: 2 });
    expect(el.querySelector(".catena-wp-back")).toBeNull();
    await panel.setWord({ key: "Matthew 5:3", index: 0 });
    expect(el.querySelector(".catena-wp-header")?.textContent).toContain("μακάριος");
    (el.querySelector(".catena-wp-back") as HTMLElement).click();
    await flush();
    expect(el.querySelector(".catena-wp-header")?.textContent).toContain("πτωχός");
    expect(el.querySelector(".catena-wp-back")).toBeNull();
  });
  it("keeps the back button when the word is missing", async () => {
    const { panel, el } = setup();
    await panel.setWord({ key: "Matthew 5:3", index: 2 });
    await panel.setWord({ key: "Matthew 5:3", index: 99 });
    expect(el.textContent).toContain("Greek data not imported");
    (el.querySelector(".catena-wp-back") as HTMLElement).click();
    await flush();
    expect(el.querySelector(".catena-wp-header")?.textContent).toContain("πτωχός");
  });
  it("shows each BDAG headword once", async () => {
    const { panel, el } = setup();
    await panel.setWord({ key: "Matthew 5:3", index: 2 });
    expect(el.querySelectorAll(".catena-wp-headword").length).toBe(0);
    expect(el.textContent!.split("πτωχός, ή, όν").length - 1).toBe(1);
    expect(el.querySelectorAll(".catena-bdag-hw").length).toBe(1);
  });
  it("keeps the back button when loading the word fails", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const { panel, el } = setup();
    await panel.setWord({ key: "Matthew 5:3", index: 2 });
    (panel as any).plugin.store.greekChapter = async () => { throw new Error("boom"); };
    await panel.setWord({ key: "Matthew 5:3", index: 0 });
    expect(el.textContent).toContain("Could not load this word.");
    expect(el.querySelector(".catena-wp-back")).not.toBeNull();
    err.mockRestore();
  });
  it("reports missing Greek data", async () => {
    const { panel, el } = setup({ chapter: null });
    await panel.setWord({ key: "Matthew 5:3", index: 2 });
    expect(el.textContent).toContain("Greek data not imported — run import-greek-nt");
  });
  it("reports missing BDAG without blanking other sections", async () => {
    const { panel, el } = setup({ bdag: false });
    await panel.setWord({ key: "Matthew 5:3", index: 2 });
    expect(el.textContent).toContain("BDAG not imported — run import-lexicon");
    expect(el.textContent).toContain("Other uses (3)");
  });
});

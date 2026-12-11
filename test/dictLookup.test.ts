// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

const reveal = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("obsidian", () => ({ MarkdownView: class MarkdownView {} }));
vi.mock("../src/ui/ReaderView", () => ({ ReaderView: class ReaderView {} }));
vi.mock("../src/ui/DictionaryPanel", () => ({ revealDictionaryPanel: reveal }));
import { MarkdownView } from "obsidian";
import { ReaderView } from "../src/ui/ReaderView";
import { addLookupItem, dictRefresher, hasDictionary, lookupCheckCallback, selectionTerm } from "../src/ui/dictLookup";

afterEach(() => { reveal.mockClear(); vi.restoreAllMocks(); });

function plugin(o: { editor?: string; reader?: string; dict?: boolean } = {}): any {
  const md = Object.assign(new (MarkdownView as any)(), { editor: { getSelection: () => o.editor ?? "" } });
  const rv = Object.assign(new (ReaderView as any)(), { selection: () => (o.reader ? { text: o.reader } : null) });
  return {
    dictAvailable: o.dict ?? false,
    store: { version: 1, dictIndex: async () => (o.dict ? {} : null) },
    app: { workspace: { getActiveViewOfType: (c: unknown) => (c === MarkdownView ? (o.editor !== undefined ? md : null) : o.reader !== undefined ? rv : null) } },
  };
}
const domSel = (s: string) => vi.spyOn(window, "getSelection").mockReturnValue({ toString: () => s } as any);
const fakeMenu = () => {
  const items: { title?: string; icon?: string; click?: () => void }[] = [];
  return { items, addItem: (cb: (i: any) => void) => {
    const it: any = {}; const i = { setTitle: (t: string) => ((it.title = t), i), setIcon: (t: string) => ((it.icon = t), i), onClick: (f: () => void) => ((it.click = f), i) };
    cb(i); items.push(it);
  } } as any;
};

describe("dictLookup", () => {
  it("selectionTerm prefers editor, then reader, then DOM", () => {
    domSel("dom");
    expect(selectionTerm(plugin({ editor: " ed ", reader: "rd" }))).toBe("ed");
    expect(selectionTerm(plugin({ editor: "", reader: "rd" }))).toBe("rd");
    expect(selectionTerm(plugin())).toBe("dom");
  });
  it("selectionTerm rejects empty and >80 chars", () => {
    domSel("   ");
    expect(selectionTerm(plugin())).toBeNull();
    expect(selectionTerm(plugin({ editor: "x".repeat(81) }))).toBeNull();
    expect(selectionTerm(plugin({ editor: "x".repeat(80) }))).toBe("x".repeat(80));
  });
  it("hidden without data", async () => {
    const p = plugin({ editor: "Apollos", dict: false });
    const m = fakeMenu();
    addLookupItem(m, p, "Apollos");
    expect(m.items).toEqual([]);
    expect(lookupCheckCallback(p)(true)).toBe(false);
    expect(await hasDictionary(p)).toBe(false);
    expect(p.dictAvailable).toBe(false);
  });
  it("with data: menu item calls revealDictionaryPanel with the selected term", async () => {
    const p = plugin({ editor: "Apollos", dict: true });
    expect(await hasDictionary(p)).toBe(true);
    expect(p.dictAvailable).toBe(true);
    const m = fakeMenu();
    addLookupItem(m, p, " Apollos ");
    expect(m.items).toHaveLength(1);
    expect(m.items[0].title).toBe("Look up in Bible dictionary");
    expect(m.items[0].icon).toBe("book-open");
    m.items[0].click!();
    expect(reveal).toHaveBeenCalledWith(p, { term: "Apollos" });
    reveal.mockClear();
    expect(lookupCheckCallback(p)(true)).toBe(true);
    expect(reveal).not.toHaveBeenCalled();
    expect(lookupCheckCallback(p)(false)).toBe(true);
    expect(reveal).toHaveBeenCalledWith(p, { term: "Apollos" });
  });
  it("dictAvailable flips after a store version change without a leaf change", async () => {
    const p = plugin({ dict: false });
    let has = false;
    p.store.dictIndex = async () => (has ? {} : null);
    const refresh = dictRefresher(p);
    refresh();
    await vi.waitFor(() => expect(p.store.version).toBe(1));
    await new Promise((r) => setTimeout(r, 0));
    expect(p.dictAvailable).toBe(false);
    has = true; p.store.version++; // what store.invalidate does after an import
    refresh();
    await vi.waitFor(() => expect(p.dictAvailable).toBe(true));
  });
});

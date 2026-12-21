// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("obsidian", () => {
  class Base { app: any; constructor(public leaf: any) { this.app = leaf?.app; } }
  return {
    ItemView: Base, Plugin: Base, PluginSettingTab: Base, Setting: Base, Modal: Base, Menu: Base,
    FuzzySuggestModal: Base, Notice: class {}, TFile: Base,
    debounce: (f: () => void) => Object.assign(() => {}, { run: f, cancel: () => {} }),
    setIcon: () => {}, normalizePath: (p: string) => p,
  };
});

import { openReader, ReaderView } from "../src/ui/ReaderView";

let leaves: any[], recent: any, plugin: any;
function leaf(bookId: string, activeTime = 0) {
  const l: any = { activeTime, updateHeader: vi.fn(), app: {}, getViewState: () => ({ state: { bookId } }), loadIfDeferred: vi.fn(async () => {}) };
  l.view = new ReaderView(l, plugin);
  l.view.bookId = bookId;
  l.view.goTo = vi.fn(async () => true);
  l.setViewState = vi.fn(async (s: any) => { l.view.bookId = s.state.bookId; });
  return l;
}
beforeEach(() => {
  leaves = []; recent = null;
  plugin = {
    store: { books: async () => [{ bookId: "nasb", title: "NASB 2020", kind: "bible" }] },
    app: { workspace: {
      getLeavesOfType: () => leaves, getMostRecentLeaf: () => recent, revealLeaf: vi.fn(async () => {}),
      getLeaf: vi.fn(() => { const l = leaf(""); leaves.push(l); return l; }),
    } },
  };
});

describe("openReader with several tabs of one book", () => {
  it("uses the tab the owner is in", async () => {
    leaves = [leaf("nasb", 9), leaf("nasb", 1)];
    recent = leaves[1];
    expect(await openReader(plugin, "nasb", { verse: "John 3:16" })).toBe(leaves[1].view);
    expect(leaves[1].view.goTo).toHaveBeenCalledWith({ verse: "John 3:16" });
    expect(leaves[0].view.goTo).not.toHaveBeenCalled();
  });
  it("otherwise the last used one, without loading tabs of other books", async () => {
    leaves = [leaf("nasb", 1), leaf("other", 9), leaf("nasb", 5)];
    recent = leaves[1];
    expect(await openReader(plugin, "nasb")).toBe(leaves[2].view);
    expect(leaves[1].loadIfDeferred).not.toHaveBeenCalled();
  });
  it("opens another tab when asked", async () => {
    leaves = [leaf("nasb")];
    const v = await openReader(plugin, "nasb", undefined, true);
    expect(leaves).toHaveLength(2);
    expect(v).toBe(leaves[1].view);
  });
  it("duplicates a tab at its own place", async () => {
    const l = leaf("nasb");
    l.view.lastCfi = "cfi-1";
    await l.view.duplicate();
    expect(leaves[0].setViewState).toHaveBeenCalledWith({ type: "catena-reader", state: { bookId: "nasb", position: "cfi-1" }, active: true });
  });
});

describe("reader tab title", () => {
  const info = { bookId: "nasb", title: "NASB 2020", kind: "bible" };
  const at = (path: string) => ({ spine: 0, href: "a", path, text: 1, offset: 0 });
  function reader(kind = "bible") {
    document.body.innerHTML = "<p>one</p><p>two</p>";
    plugin.store.versemap = async () => ({ books: { Matthew: {
      "12": { "1": { start: at("/p[1]"), end: { ...at("/p[1]"), offset: 3 } } },
      "13": { "1": { start: at("/p[2]"), end: { ...at("/p[2]"), offset: 3 } } },
    } } });
    const l = leaf("nasb");
    l.view.info = { ...info, kind };
    const show = (i: number) => {
      const range = document.createRange(); range.setStart(document.querySelectorAll("p")[i].firstChild!, 1);
      l.view.view = { lastLocation: { range }, renderer: { getContents: () => [{ index: 0, doc: document }] }, book: { sections: [{ id: "a" }] } };
      return l.view.updateTitle();
    };
    return { l, show };
  }
  it("shows book, chapter and verse, then the Bible, and follows the page", async () => {
    const { l, show } = reader();
    expect(l.view.getDisplayText()).toBe("NASB 2020");
    await show(0);
    expect(l.view.getDisplayText()).toBe("Matthew 12:1 NASB 2020");
    await show(1);
    expect(l.view.getDisplayText()).toBe("Matthew 13:1 NASB 2020");
    expect(l.updateHeader).toHaveBeenCalledTimes(2);
    await show(1);
    expect(l.updateHeader).toHaveBeenCalledTimes(2);
  });
  it("leaves other books alone", async () => {
    const { l, show } = reader("book");
    await show(0);
    expect(l.view.getDisplayText()).toBe("NASB 2020");
  });
});

import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", () => {
  class Base { constructor(..._a: unknown[]) {} setPlaceholder() {} }
  return {
    ItemView: Base, Plugin: Base, PluginSettingTab: Base, Setting: Base, Modal: Base, Menu: Base,
    FuzzySuggestModal: Base, Notice: Base, TFile: Base,
    debounce: (f: () => void) => Object.assign(f, { run: f, cancel: () => {} }),
    setIcon: () => {}, normalizePath: (p: string) => p,
  };
});

describe("reader module", () => {
  it("exports openReader and the view type", async () => {
    const m = await import("../src/ui/ReaderView");
    expect(typeof m.openReader).toBe("function");
    expect(m.VIEW_TYPE_READER).toBe("catena-reader");
    expect(typeof m.ReaderView).toBe("function");
  });
  it("OpenBookModal lists books with their kind", async () => {
    const { OpenBookModal } = await import("../src/ui/modals");
    const books = [{ bookId: "nasb2020", title: "NASB 2020", author: null, notePath: "", epubPath: "", kind: "bible" as const }];
    const m = new OpenBookModal({} as never, books, () => {});
    expect(m.getItems()).toBe(books);
    expect(m.getItemText(books[0])).toBe("NASB 2020 — Bible");
  });
});

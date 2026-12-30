// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", () => ({ Notice: class {}, Menu: class {}, Modal: class {} }));
vi.mock("../src/ui/ReaderView", () => ({ openReader: vi.fn() }));
vi.mock("../src/ui/dictLookup", () => ({ addLookupItem: vi.fn() }));

import { openReader } from "../src/ui/ReaderView";
import { attachReaderRefs } from "../src/ui/readerRefs";

describe("attachReaderRefs dispose", () => {
  it("removes its css-change listener from the workspace (no leak per book switch)", () => {
    const ref = { id: "css" };
    const workspace = { on: vi.fn(() => ref), offref: vi.fn() };
    const plugin = { app: { workspace }, store: {} } as any;
    const reader = {
      bookId: "b", view: document.createElement("div"),
      onSectionLoad: vi.fn(() => () => {}), registerEvent: vi.fn(),
    } as any;
    const layer = attachReaderRefs(plugin, reader);
    expect(workspace.on).toHaveBeenCalledWith("css-change", expect.any(Function));
    expect(reader.registerEvent).not.toHaveBeenCalled();
    layer.dispose();
    expect(workspace.offref).toHaveBeenCalledWith(ref);
  });
});

it("a reference in a book opens in a new tab with Command-click", async () => {
  const page = document.implementation.createHTMLDocument();
  page.body.innerHTML = "<p>See Rom 8:28 here.</p>";
  const at = (offset: number) => ({ spine: 0, path: "/p[1]", text: 1, offset });
  const ref = {
    id: "r1", label: "Rom 8:28", confidence: "explicit", start: at(4), end: at(12),
    target: { book: "Romans", chapter: 8, verse: 28, chapter_end: 8, verse_end: 28 },
  };
  const refs = Promise.resolve({ refs: [ref] });
  const overrides = Promise.resolve({ overrides: [] });
  const plugin = {
    app: { workspace: { on: vi.fn(), offref: vi.fn() } }, settings: { verseLinkTarget: "reader" },
    store: { refs: () => refs, overrides: () => overrides, settings: async () => ({ default_translation: "bsb", translations: {} }) },
  } as any;
  const view = document.createElement("div") as any;
  view.renderer = { getContents: () => [{ index: 0, doc: page }] };
  view.addAnnotation = vi.fn(async () => {});
  view.deleteAnnotation = vi.fn(async () => {});
  let loaded!: (index: number, doc: Document) => void;
  const reader = { bookId: "b", view, cfiFor: () => "cfi1", onSectionLoad: (f: typeof loaded) => { loaded = f; return () => {}; } } as any;
  const layer = attachReaderRefs(plugin, reader);
  loaded(0, page);
  // as foliate does it: its own click listener on the page reports the annotation
  page.addEventListener("click", () => view.dispatchEvent(new CustomEvent("show-annotation", { detail: { value: "cfi1", index: 0 } })));
  view.dispatchEvent(new CustomEvent("create-overlay", { detail: { index: 0 } }));
  await vi.waitFor(() => expect(view.addAnnotation).toHaveBeenCalled());
  await new Promise((r) => setTimeout(r, 0));
  for (const metaKey of [true, false]) {
    page.querySelector("p")!.dispatchEvent(new MouseEvent("click", { bubbles: true, metaKey }));
    await vi.waitFor(() => expect(openReader).toHaveBeenLastCalledWith(plugin, "bsb", { verse: "Romans 8:28" }, metaKey));
  }
  layer.dispose();
});

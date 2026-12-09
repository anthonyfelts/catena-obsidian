// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("obsidian", async () => {
  const { StateField } = await import("@codemirror/state");
  return {
    Notice: class {},
    MarkdownRenderChild: class {},
    editorLivePreviewField: StateField.define<boolean>({ create: () => true, update: (v) => v }),
    editorInfoField: StateField.define({ create: () => ({ file: { path: "Bible/Matthew/Matthew 5.md" } }), update: (v) => v }),
  };
});
vi.mock("../src/ui/ReaderView", () => ({ openReader: vi.fn() }));
const data = { cites: new Map(), notes: new Map(), xrefs: new Map(), titles: new Map() };
let waiting: (() => void)[] = [];
const release = () => { waiting.forEach((r) => r()); waiting = []; };
vi.mock("../src/ui/verseSections", () => ({
  pageData: vi.fn(() => new Promise((res) => waiting.push(() => res(data)))),
  renderCites: vi.fn(), renderHighlights: vi.fn(), renderNotes: vi.fn(), renderXrefs: vi.fn(),
}));

import { EditorView } from "@codemirror/view";
import { editorInfoField, editorLivePreviewField } from "obsidian";
import { liveRowsExtension, refreshLiveRows } from "../src/ui/liveRows";
import { REGION_END, REGION_START } from "../src/core/verify";

beforeAll(() => {
  const P = HTMLElement.prototype as any;
  P.createEl = function (tag: string, o: { text?: string; cls?: string } = {}) {
    const el = document.createElement(tag);
    if (o.text) el.textContent = o.text;
    if (o.cls) el.className = o.cls;
    this.appendChild(el);
    return el;
  };
  P.createDiv = function (o?: object) { return this.createEl("div", o); };
  P.createSpan = function (o?: object) { return this.createEl("span", o); };
  P.addClass = function (c: string) { this.classList.add(c); };
  P.toggleClass = function (c: string, on: boolean) { this.classList.toggle(c, on); };
  P.setText = function (t: string) { this.textContent = t; };
  P.show = function () { this.style.display = ""; };
  P.hide = function () { this.style.display = "none"; };
});

const doc = [
  "---", "type: study-page", "book: Matthew", "chapter: 5", "---",
  REGION_START, "**1** One. ^v1", "", "**2** Two. ^v2", REGION_END, "", "## Notes", "",
].join("\n");

function setup() {
  const offs: ReturnType<typeof vi.fn>[] = [];
  const plugin = {
    settings: { liveRows: true },
    highlights: {
      forVerse: () => [],
      onChange: vi.fn(() => { const off = vi.fn(); offs.push(off); return off; }),
    },
  } as any;
  const view = new EditorView({ doc, extensions: [editorLivePreviewField, editorInfoField, liveRowsExtension(plugin)], parent: document.body });
  return { plugin, view, offs };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("Live Preview row widgets", () => {
  it("renders a toolbar and a row per verse, and disposes each row exactly once", async () => {
    const { plugin, view, offs } = setup();
    release();
    await flush();
    expect(view.dom.querySelectorAll(".catena-sp-toolbar")).toHaveLength(1);
    expect(view.dom.querySelectorAll(".catena-sp-row")).toHaveLength(2);
    expect(offs).toHaveLength(2);

    // an edit in Notes recomputes the field; eq widgets keep their DOM and subscriptions
    view.dispatch({ changes: { from: view.state.doc.length, insert: "typing" } });
    await flush();
    expect(plugin.highlights.onChange).toHaveBeenCalledTimes(2);
    expect(offs.every((o) => o.mock.calls.length === 0)).toBe(true);

    // rewriting a verse line redraws it; CM6 hands the old row DOM to the new (eq) widget instance,
    // which is the one later destroyed: its row must still be disposed
    const v1 = view.state.doc.line(7);
    view.dispatch({ changes: { from: v1.from, to: v1.to + 1, insert: "**1** Once. ^v1\n" } });
    await flush();
    expect(plugin.highlights.onChange).toHaveBeenCalledTimes(2);
    expect(view.dom.querySelectorAll(".catena-sp-row")).toHaveLength(2);

    // setting off: rows go away and are disposed once each
    plugin.settings.liveRows = false;
    view.dispatch({ effects: refreshLiveRows.of(null) });
    expect(view.dom.querySelectorAll(".catena-sp-row")).toHaveLength(0);
    expect(offs.map((o) => o.mock.calls.length)).toEqual([1, 1]);
    view.destroy();
    expect(offs.map((o) => o.mock.calls.length)).toEqual([1, 1]);
  });

  it("never builds a row whose widget was destroyed before the data arrived", async () => {
    const { plugin, view } = setup();
    view.destroy();
    release();
    await flush();
    expect(plugin.highlights.onChange).not.toHaveBeenCalled();
  });
});

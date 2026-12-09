import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", () => ({ Notice: class {}, MarkdownRenderChild: class {}, editorInfoField: {}, editorLivePreviewField: {} }));
vi.mock("../src/ui/ReaderView", () => ({ openReader: vi.fn() }));

import { EditorState, type Extension } from "@codemirror/state";
import { WidgetType, type DecorationSet } from "@codemirror/view";
import { liveRowsField, refreshLiveRows, RowStateStore, type LiveRowsDeps } from "../src/ui/liveRows";
import { REGION_END, REGION_START } from "../src/core/verify";

const fixture = [
  "---",
  "type: study-page",
  "book: Matthew",
  "chapter: 5",
  "text: NASB 2020",
  "---",
  "# Matthew 5",
  "",
  REGION_START,
  "### Heading",
  "",
  "**1** Now when Jesus saw the crowds. ^v1",
  "",
  "**2** And He opened His mouth. ^v2",
  REGION_END,
  "",
  "## Notes",
  "",
  "my note ^v99",
].join("\n");

class FakeWidget extends WidgetType {
  constructor(readonly args: string) { super(); }
  eq(other: FakeWidget): boolean { return other.args === this.args; }
  toDOM(): HTMLElement { throw new Error("not rendered in tests"); }
}

type Deco = { from: number; widget: FakeWidget; block: boolean };

function decos(set: DecorationSet): Deco[] {
  const out: Deco[] = [];
  set.between(0, 1e9, (from, _to, d) => {
    out.push({ from, widget: d.spec.widget as FakeWidget, block: d.spec.block === true });
  });
  return out;
}

function setup(doc = fixture) {
  const flag = { on: true };
  const deps: LiveRowsDeps = {
    enabled: () => flag.on,
    path: () => "Bible/Matthew/Matthew 5.md",
    row: (path, book, chapter, verse) => new FakeWidget(`row:${path}:${book}:${chapter}:${verse}`),
    toolbar: (path, book, chapter) => new FakeWidget(`toolbar:${path}:${book}:${chapter}`),
  };
  const field = liveRowsField(deps);
  const state = EditorState.create({ doc, extensions: [field as Extension] });
  return { flag, field, state };
}

describe("liveRowsField", () => {
  it("places a toolbar and one row per verse line", () => {
    const { field, state } = setup();
    const d = decos(state.field(field));
    const p = "Bible/Matthew/Matthew 5.md";
    expect(d).toEqual([
      { from: state.doc.line(9).to, widget: expect.objectContaining({ args: `toolbar:${p}:Matthew:5` }), block: true },
      { from: state.doc.line(12).to, widget: expect.objectContaining({ args: `row:${p}:Matthew:5:1` }), block: true },
      { from: state.doc.line(14).to, widget: expect.objectContaining({ args: `row:${p}:Matthew:5:2` }), block: true },
    ]);
    expect(d.some((x) => x.widget.args.endsWith(":99"))).toBe(false);
  });

  it("no decorations when gate is off", () => {
    const off = setup();
    off.flag.on = false;
    const s = EditorState.create({ doc: fixture, extensions: [off.field as Extension] });
    expect(decos(s.field(off.field))).toEqual([]);

    const other = setup(fixture.replace("type: study-page", "type: book"));
    expect(decos(other.state.field(other.field))).toEqual([]);
  });

  it("recomputes on refreshLiveRows", () => {
    const { flag, field, state } = setup();
    flag.on = false;
    const s1 = state.update({ effects: refreshLiveRows.of(null) }).state;
    expect(decos(s1.field(field))).toEqual([]);
    flag.on = true;
    const s2 = s1.update({ effects: refreshLiveRows.of(null) }).state;
    expect(decos(s2.field(field))).toHaveLength(3);
  });

  it("keeps widget identity when text below the region changes", () => {
    const { field, state } = setup();
    const before = decos(state.field(field));
    const s = state.update({ changes: { from: state.doc.length, insert: "\nmore notes" } }).state;
    const after = decos(s.field(field));
    expect(after.map((x) => x.from)).toEqual(before.map((x) => x.from));
    after.forEach((x, i) => expect(x.widget.eq(before[i].widget)).toBe(true));
    expect(s.doc.toString()).toBe(`${fixture}\nmore notes`);
  });

  it("never changes the document", () => {
    const { flag, field, state } = setup();
    let s = state.update({ effects: refreshLiveRows.of(null) }).state;
    flag.on = false;
    s = s.update({ effects: refreshLiveRows.of(null) }).state;
    flag.on = true;
    const tr = s.update({ effects: refreshLiveRows.of(null) });
    expect(tr.docChanged).toBe(false);
    s = tr.state;
    expect(decos(s.field(field))).toHaveLength(3);
    expect(s.doc.toString()).toBe(fixture);
  });
});

describe("RowStateStore", () => {
  it("remembers a single section", () => {
    const st = new RowStateStore();
    st.set("p", 3, "cites", true);
    expect([...st.isOpen("p", 3)]).toEqual(["cites"]);
    st.set("p", 3, "cites", false);
    expect(st.isOpen("p", 3).size).toBe(0);
  });

  it("setAll opens and closes all five sections without touching other paths", () => {
    const st = new RowStateStore();
    st.set("q", 1, "notes", true);
    st.setAll("p", [1, 2], true);
    for (const v of [1, 2]) expect([...st.isOpen("p", v)].sort()).toEqual(["cites", "compare", "highlights", "notes", "xrefs"]);
    st.setAll("p", [1, 2], false);
    expect(st.isOpen("p", 1).size).toBe(0);
    expect(st.isOpen("p", 2).size).toBe(0);
    expect([...st.isOpen("q", 1)]).toEqual(["notes"]);
  });
});

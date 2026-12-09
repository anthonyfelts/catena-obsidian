/**
 * Study-page rows in Live Preview: the same per-verse rows as Reading view, drawn as CM6 block
 * widgets under each `^vN` line of the generated region. Display only: never changes the document.
 */
import { StateEffect, StateField, type EditorState, type Extension, type StateEffectType } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import { editorInfoField, editorLivePreviewField } from "obsidian";
import type CatenaPlugin from "../main";
import { regionStartLine, studyPageOf, verseLines } from "../core/liveRows";
import { ALL_EVENT, buildToolbar, buildVerseRow, type SectionId } from "./studyPage";
import { pageData } from "./verseSections";

/** Forces the field to recompute (e.g. after the setting changes). */
export const refreshLiveRows: StateEffectType<null> = StateEffect.define<null>();

export interface LiveRowsDeps {
  enabled(state: EditorState): boolean;
  path(state: EditorState): string;
  row(path: string, book: string, chapter: number, verse: number): WidgetType;
  toolbar(path: string, book: string, chapter: number): WidgetType;
}

/** The leading frontmatter block (through its closing `---`), or null when the note has none. */
function frontmatterLines(state: EditorState): string[] | null {
  const doc = state.doc;
  if (doc.lines < 2 || doc.line(1).text.trim() !== "---") return null;
  const out = [doc.line(1).text];
  for (let n = 2; n <= doc.lines; n++) {
    const text = doc.line(n).text;
    out.push(text);
    if (text.trim() === "---") return out;
  }
  return null;
}

function compute(deps: LiveRowsDeps, state: EditorState): DecorationSet {
  if (!deps.enabled(state)) return Decoration.none;
  const fm = frontmatterLines(state);
  if (!fm) return Decoration.none;
  const page = studyPageOf(fm);
  if (!page) return Decoration.none;
  const lines = state.doc.toJSON();
  const verses = verseLines(lines);
  if (!verses.length) return Decoration.none;
  const path = deps.path(state);
  const ranges = [];
  const start = regionStartLine(lines);
  if (start !== null) {
    const widget = deps.toolbar(path, page.book, page.chapter);
    ranges.push(Decoration.widget({ widget, block: true, side: 1 }).range(state.doc.line(start + 1).to));
  }
  for (const { line, verse } of verses) {
    const widget = deps.row(path, page.book, page.chapter, verse);
    ranges.push(Decoration.widget({ widget, block: true, side: 1 }).range(state.doc.line(line + 1).to));
  }
  return Decoration.set(ranges, true);
}

/** Block widgets must come from a StateField. Recomputes on edits, refreshes and gate changes. */
export function liveRowsField(deps: LiveRowsDeps): StateField<DecorationSet> {
  return StateField.define<DecorationSet>({
    create: (state) => compute(deps, state),
    update(value, tr) {
      if (tr.docChanged || tr.effects.some((e) => e.is(refreshLiveRows)) || deps.enabled(tr.startState) !== deps.enabled(tr.state)
        || deps.path(tr.startState) !== deps.path(tr.state)) {
        return compute(deps, tr.state);
      }
      return value.map(tr.changes);
    },
    provide: (f) => EditorView.decorations.from(f),
  });
}

const ALL_SECTIONS: readonly SectionId[] = ["highlights", "cites", "notes", "xrefs", "compare"];
const NONE: ReadonlySet<SectionId> = new Set();

/** Open sections per note path and verse; outlives widgets (scrolling, re-creation). */
export class RowStateStore {
  private open = new Map<string, Set<SectionId>>();

  private key(path: string, verse: number): string {
    return `${path}\u0000${verse}`;
  }

  isOpen(path: string, verse: number): ReadonlySet<SectionId> {
    return this.open.get(this.key(path, verse)) ?? NONE;
  }

  set(path: string, verse: number, id: SectionId, open: boolean): void {
    const k = this.key(path, verse);
    const s = this.open.get(k) ?? new Set<SectionId>();
    if (open) s.add(id);
    else s.delete(id);
    if (s.size) this.open.set(k, s);
    else this.open.delete(k);
  }

  setAll(path: string, verses: number[], open: boolean): void {
    for (const v of verses) {
      if (open) this.open.set(this.key(path, v), new Set(ALL_SECTIONS));
      else this.open.delete(this.key(path, v));
    }
  }
}

type RowHandle = { destroyed: boolean; dispose?: () => void };
/**
 * Keyed by DOM, not by widget: when an `eq` widget replaces another, CM6 hands the old DOM to the new
 * instance and later calls `destroy` on that one, so the handle must be reachable from any instance.
 */
const rowHandles = new WeakMap<HTMLElement, RowHandle>();

class VerseRowWidget extends WidgetType {
  constructor(
    private plugin: CatenaPlugin, private store: RowStateStore,
    readonly path: string, readonly book: string, readonly chapter: number, readonly verse: number,
  ) {
    super();
  }

  eq(other: WidgetType): boolean {
    return other instanceof VerseRowWidget && other.path === this.path && other.verse === this.verse;
  }

  toDOM(): HTMLElement {
    const container = document.createElement("div");
    container.className = "catena-lp-row";
    const handle: RowHandle = { destroyed: false };
    rowHandles.set(container, handle);
    const { plugin, store, path, book, chapter, verse } = this;
    pageData(plugin, book, chapter).then((data) => {
      if (handle.destroyed) return; // gone before the data arrived: never subscribe
      const row = buildVerseRow(plugin, container, {
        sourcePath: path, book, chapter, verse, data,
        open: store.isOpen(path, verse),
        onToggle: (id, open) => store.set(path, verse, id, open),
      });
      handle.dispose = row.dispose;
    }).catch((e) => console.error("Catena study page:", e));
    return container;
  }

  destroy(dom: HTMLElement): void {
    const handle = rowHandles.get(dom);
    if (!handle || handle.destroyed) return;
    handle.destroyed = true;
    handle.dispose?.();
    rowHandles.delete(dom);
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class ToolbarWidget extends WidgetType {
  constructor(private store: RowStateStore, readonly path: string) {
    super();
  }

  eq(other: WidgetType): boolean {
    return other instanceof ToolbarWidget && other.path === this.path;
  }

  toDOM(view: EditorView): HTMLElement {
    return buildToolbar((open) => {
      // rows scrolled out of view are rebuilt from the store, so record every verse first
      const verses = verseLines(view.state.doc.toJSON()).map((v) => v.verse);
      this.store.setAll(this.path, verses, open);
      view.dom.querySelectorAll(".catena-sp-row").forEach((r) => r.dispatchEvent(new CustomEvent(ALL_EVENT, { detail: open })));
    });
  }

  ignoreEvent(): boolean {
    return true;
  }
}

/** The Obsidian adapter: Live Preview only, gated by the `liveRows` setting. */
export function liveRowsExtension(plugin: CatenaPlugin): Extension {
  const store = new RowStateStore();
  return liveRowsField({
    enabled: (state) => plugin.settings.liveRows && state.field(editorLivePreviewField, false) === true,
    path: (state) => state.field(editorInfoField, false)?.file?.path ?? "",
    row: (path, book, chapter, verse) => new VerseRowWidget(plugin, store, path, book, chapter, verse),
    toolbar: (path) => new ToolbarWidget(store, path),
  });
}

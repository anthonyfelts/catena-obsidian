/** Scripture reference links inside book sections: decoration, click, hover, and corrections. */
import { App, Menu, Modal, Notice } from "obsidian";
import type CatenaPlugin from "../main";
import { parseTyped } from "../core/canon";
import { hitTest, type HitEntry, type Rect } from "../core/hittest";
import { effectiveRefs, isGuessed, matchOverrides, targetLabel } from "../core/refsindex";
import type { Override, Ref, Target } from "../core/types";
import { verseKey } from "../core/verses";
import { openVerseLink } from "./bibleNav";
import type { ReaderView } from "./ReaderView";
import { annotateSection, clearAnnotations, drawerFor, readAccent, stateOf, type CatenaAnnotation, type RefItem } from "./refAnnotations";
import { wantsNewTab } from "./newTab";

const HOVER_DELAY_MS = 250;

export class ChangeVerseModal extends Modal {
  private input!: HTMLInputElement;

  constructor(app: App, private initial: string, private onSubmit: (t: Target) => void | Promise<void>) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText("Change verse");
    const row = this.contentEl.createDiv({ cls: "catena-goto" });
    this.input = row.createEl("input", { type: "text", attr: { placeholder: "Rom 8:28" } });
    this.input.value = this.initial;
    const ok = row.createEl("button", { text: "Save", cls: "mod-cta" });
    ok.onclick = () => void this.submit();
    this.input.onkeydown = (e) => {
      if (e.key === "Enter") { e.preventDefault(); void this.submit(); }
    };
    this.input.focus();
    this.input.select();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private async submit(): Promise<void> {
    const t = parseTyped(this.input.value);
    if (!t) {
      new Notice(`Catena: cannot read "${this.input.value}" as a verse (try "Rom 8:28").`);
      return;
    }
    this.close();
    try { await this.onSubmit(t); } catch (e) { console.error("Catena change verse:", e); }
  }
}

/** Open the study page for a ref's first verse; never creates a note. */
export async function openRefTarget(plugin: CatenaPlugin, ref: Ref, newTab = false): Promise<void> {
  const t = ref.target;
  await openVerseLink(plugin, verseKey(t.book, t.chapter, t.verse), newTab);
}

/** Text of the target verse(s) in the default translation. */
async function verseText(plugin: CatenaPlugin, t: Target): Promise<{ text: string; label: string } | null> {
  const s = await plugin.store.settings();
  const id = s.default_translation;
  const label = s.translations[id] ?? id;
  const last = t.chapter_end === t.chapter ? Math.min(t.verse_end, t.verse + 4) : t.verse;
  const parts: string[] = [];
  for (let v = t.verse; v <= last; v++) {
    const e = await plugin.store.verse(id, t.book, t.chapter, v);
    if (e) parts.push(e.text.trim());
  }
  const more = last < t.verse_end || t.chapter_end !== t.chapter ? " …" : "";
  return parts.length ? { text: parts.join(" ") + more, label } : null;
}

function framePos(doc: Document, x: number, y: number): { x: number; y: number } {
  const fr = (doc.defaultView?.frameElement as HTMLElement | null)?.getBoundingClientRect();
  return { x: (fr?.left ?? 0) + x, y: (fr?.top ?? 0) + y };
}

const HOVER_THROTTLE_MS = 50;

type SectionState = { index: number; entries: Map<string, { id: string; range: Range; rects: Rect[] }>; dirty: boolean };

export type RefLayer = { dispose: () => void; entries: (doc: Document) => HitEntry[] };
export type RefLayerOptions = {
  /** True when another layer (highlights) owns the point: refs then ignore hover/right-click there. */
  yieldAt?: (doc: Document, x: number, y: number) => boolean;
  /** Called after this layer (re)added annotations in a section, so highlights can be re-added on top. */
  afterDecorate?: (index: number) => void;
};

/** Attach reference links to every section of a (non-Bible) reader as overlay annotations. */
export function attachReaderRefs(plugin: CatenaPlugin, reader: ReaderView, opts: RefLayerOptions = {}): RefLayer {
  const bookId = reader.bookId;
  const view = reader.view;
  const overridesPath = `_system/books/${bookId}/overrides.json`;
  const wired = new WeakSet<Document>();
  const tokens = new WeakMap<Document, number>();
  const sections = new WeakMap<Document, SectionState>();
  /** cfi -> ref id, across sections */
  const cfiToId = new Map<string, string>();
  const cfisBySection = new Map<number, Set<string>>();
  let disposed = false;
  let popover: HTMLElement | null = null;
  let hoverTimer: number | undefined;
  let lastMove = 0;
  let hoverId: string | null = null;
  let color = readAccent();

  type Data = { all: Ref[]; overrides: Override[]; items: RefItem[]; byId: Map<string, RefItem>; matched: Map<string, Override> };
  // Data is rebuilt only when the store hands back new refs/overrides (it caches per path and
  // is invalidated on save and on vault changes), so pointer moves and loads reuse it.
  let memo: { refsP: Promise<unknown>; ovP: Promise<unknown>; data: Data } | null = null;
  const load = async (): Promise<Data> => {
    const refsP = plugin.store.refs(bookId);
    const ovP = plugin.store.overrides(bookId);
    const [rf, ov] = await Promise.all([refsP, ovP]);
    if (memo && memo.refsP === refsP && memo.ovP === ovP) return memo.data;
    const data = build(rf.refs, ov);
    memo = { refsP, ovP, data };
    return data;
  };
  const build = (all: Ref[], ov: { overrides: Override[] }): Data => {
    const effById = new Map(effectiveRefs(all, ov.overrides).map((r) => [r.id, r]));
    const items: RefItem[] = all.map((r) => {
      const e = effById.get(r.id);
      return e ? { ref: e, state: stateOf(e, false) } : { ref: r, state: "removed" };
    });
    return { all, overrides: ov.overrides, items, byId: new Map(items.map((i) => [i.ref.id, i])), matched: matchOverrides(all, ov.overrides) };
  };

  const closePopover = () => {
    window.clearTimeout(hoverTimer);
    popover?.remove();
    popover = null;
    hoverId = null;
  };

  // draw each annotation foliate asks us to draw
  const onDraw = (e: Event) => {
    const { draw, annotation, doc, range } = (e as CustomEvent).detail as {
      draw: (fn: ReturnType<typeof drawerFor>, opts?: unknown) => void; annotation: CatenaAnnotation; doc: Document; range: Range;
    };
    const c = annotation?.catena;
    if (!c?.refId) return;
    draw(drawerFor(c.state, c.color));
    const st = sections.get(doc);
    if (st) { st.entries.set(annotation.value, { id: c.refId, range, rects: [] }); st.dirty = true; }
  };
  view.addEventListener("draw-annotation", onDraw);

  const rectsOf = (st: SectionState): HitEntry[] => {
    if (st.dirty) {
      for (const en of st.entries.values()) {
        en.rects = Array.from(en.range.getClientRects()).map((r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom }));
      }
      st.dirty = false;
    }
    return Array.from(st.entries.values(), (en) => ({ id: en.id, rects: en.rects }));
  };
  const markDirty = () => {
    for (const { doc } of view.renderer?.getContents?.() ?? []) { const st = sections.get(doc); if (st) st.dirty = true; }
  };
  const onRelocate = () => markDirty();
  view.addEventListener("relocate", onRelocate);

  const decorate = async (index: number, doc: Document): Promise<void> => {
    const token = (tokens.get(doc) ?? 0) + 1;
    tokens.set(doc, token);
    wire(doc);
    const data = await load().catch((e) => {
      console.warn("Catena refs: not available for", bookId, e);
      return null;
    });
    if (!data || disposed || tokens.get(doc) !== token) return;
    const st: SectionState = { index, entries: new Map(), dirty: true };
    sections.set(doc, st);
    const map = await annotateSection(view, doc, index, data.items, (i, r) => reader.cfiFor(i, r), color);
    if (disposed || tokens.get(doc) !== token) return;
    const old = cfisBySection.get(index);
    if (old) {
      const gone = [...old].filter((c) => !map.has(c));
      clearAnnotations(view, gone);
      for (const c of gone) cfiToId.delete(c);
    }
    cfisBySection.set(index, new Set(map.keys()));
    for (const [c, id] of map) cfiToId.set(c, id);
    opts.afterDecorate?.(index);
  };

  const redecorateAll = async (): Promise<void> => {
    for (const { index, doc } of view.renderer?.getContents?.() ?? []) await decorate(index, doc);
  };

  /** Re-add just one ref's annotation (same CFI replaces the old drawing). */
  const refreshRef = async (refId: string): Promise<void> => {
    const data = await load();
    const item = data.byId.get(refId);
    if (!item) return;
    for (const { index, doc } of view.renderer?.getContents?.() ?? []) {
      if (index !== item.ref.start.spine) continue;
      const map = await annotateSection(view, doc, index, [item], (i, r) => reader.cfiFor(i, r), color);
      const set = cfisBySection.get(index) ?? new Set<string>();
      for (const [c, id] of map) { set.add(c); cfiToId.set(c, id); }
      cfisBySection.set(index, set);
      opts.afterDecorate?.(index);
    }
  };

  const saveOverrides = async (next: Override[], refId: string): Promise<void> => {
    try {
      await plugin.writer.writeJson(overridesPath, { overrides: next });
    } catch (e) {
      console.error("Catena: saving correction failed", e);
      new Notice(`Catena: could not save the correction (${(e as Error).message}).`);
      return;
    }
    plugin.store.invalidate(overridesPath);
    if (!disposed) await refreshRef(refId);
  };

  const correct = async (ref: Ref, make: () => Override | null): Promise<void> => {
    const data = await load();
    const orig = data.all.find((r) => r.id === ref.id) ?? ref;
    const cur = data.matched.get(ref.id);
    const made = make();
    const next = data.overrides.filter((o) => o !== cur);
    if (made) next.push({ ...made, ref_id: orig.id, label: orig.label });
    await saveOverrides(next, orig.id);
  };

  const showPopover = async (rect: Rect, doc: Document, item: RefItem): Promise<void> => {
    const { ref, state } = item;
    const v = await verseText(plugin, ref.target).catch(() => null);
    if (disposed || hoverId !== ref.id) return;
    popover?.remove();
    const pop = reader.contentEl.createDiv({ cls: "popover hover-popover catena-ref-popover" });
    const head = state === "removed"
      ? `${ref.label} (marked: not a Bible reference)`
      : `${ref.label} → ${targetLabel(ref.target)}${isGuessed(ref) ? " (guessed)" : ""}`;
    pop.createDiv({ cls: "catena-ref-popover-head", text: head });
    if (state !== "removed") {
      pop.createDiv({ cls: "catena-ref-popover-text", text: v ? v.text : "Verse text not available." });
      if (v) pop.createDiv({ cls: "catena-ref-popover-tr", text: v.label });
    }
    popover = pop;
    const fr = (doc.defaultView?.frameElement as HTMLElement | null)?.getBoundingClientRect();
    const cr = reader.contentEl.getBoundingClientRect();
    const width = Math.min(380, cr.width - 16);
    const x = (fr?.left ?? 0) + rect.left - cr.left;
    const y = (fr?.top ?? 0) + rect.bottom - cr.top + 4;
    pop.style.width = `${width}px`;
    pop.style.left = `${Math.max(8, Math.min(x, cr.width - width - 8))}px`;
    pop.style.top = `${Math.max(8, Math.min(y, cr.height - 100))}px`;
  };

  const itemAt = async (doc: Document, x: number, y: number): Promise<{ item: RefItem; rect: Rect; data: Data } | null> => {
    const st = sections.get(doc);
    if (!st || opts.yieldAt?.(doc, x, y)) return null;
    const hit = hitTest(rectsOf(st), x, y);
    if (!hit) return null;
    const data = await load().catch(() => null);
    const item = data?.byId.get(hit.id);
    return data && item ? { item, rect: hit.rect, data } : null;
  };

  const menuFor = (doc: Document, item: RefItem, data: Data, e: MouseEvent): void => {
    const { ref, state } = item;
    const menu = new Menu();
    menu.addItem((i) => i.setTitle("Change verse…").setIcon("pencil").onClick(() => {
      new ChangeVerseModal(plugin.app, targetLabel(ref.target), (t) =>
        correct(ref, () => ({ ref_id: ref.id, label: ref.label, action: "retarget", target: t }))).open();
    }));
    if (state !== "removed") {
      menu.addItem((i) => i.setTitle("Not a Bible reference").setIcon("x").onClick(() => {
        void correct(ref, () => ({ ref_id: ref.id, label: ref.label, action: "remove", target: null })).catch(console.error);
      }));
    }
    if (data.matched.get(ref.id)) {
      menu.addItem((i) => i.setTitle("Undo correction").setIcon("undo").onClick(() => {
        void correct(ref, () => null).catch(console.error);
      }));
    }
    menu.showAtPosition(framePos(doc, e.clientX, e.clientY));
  };

  function wire(doc: Document): void {
    if (wired.has(doc)) return;
    wired.add(doc);
    doc.addEventListener("pointermove", (e) => {
      const now = Date.now();
      if (now - lastMove < HOVER_THROTTLE_MS) return;
      lastMove = now;
      void itemAt(doc, e.clientX, e.clientY).then((h) => {
        if (!h) { if (hoverId) closePopover(); return; }
        if (hoverId === h.item.ref.id) return;
        closePopover();
        hoverId = h.item.ref.id;
        hoverTimer = window.setTimeout(() => void showPopover(h.rect, doc, h.item).catch(console.error), HOVER_DELAY_MS);
      });
    });
    doc.addEventListener("contextmenu", (e) => {
      const st = sections.get(doc);
      if (!st || opts.yieldAt?.(doc, e.clientX, e.clientY) || !hitTest(rectsOf(st), e.clientX, e.clientY)) return;
      e.preventDefault();
      closePopover();
      void itemAt(doc, e.clientX, e.clientY).then((h) => h && menuFor(doc, h.item, h.data, e)).catch(console.error);
    }, true);
    doc.addEventListener("pointerdown", closePopover);
    doc.defaultView?.addEventListener("resize", () => { const st = sections.get(doc); if (st) st.dirty = true; });
  }

  // foliate fires show-annotation for a click on any annotation; open ours
  let newTab = false; // show-annotation does not say which keys were held, so note it at the click
  const onShow = (e: Event) => {
    const { value, index } = (e as CustomEvent).detail as { value: string; index: number };
    const id = cfiToId.get(value);
    if (!id) return;
    const doc = view.renderer?.getContents?.().find((c) => c.index === index)?.doc;
    const sel = doc?.getSelection();
    if (sel && !sel.isCollapsed) return;
    closePopover();
    const inNewTab = newTab;
    void load().then((d) => {
      const item = d.byId.get(id);
      if (item && item.state !== "removed") return openRefTarget(plugin, item.ref, inNewTab);
    }).catch(console.error);
  };
  view.addEventListener("show-annotation", onShow);

  // foliate emits load before the overlayer exists; draw once both are known
  const docs = new Map<number, Document>();
  const off = reader.onSectionLoad((index, doc) => {
    docs.set(index, doc);
    doc.addEventListener("click", (e) => { newTab = wantsNewTab(e); }, true);
    wire(doc);
    const ready = (view.renderer?.getContents?.() ?? []).find((c) => c.index === index) as { overlayer?: unknown } | undefined;
    if (ready?.overlayer) void decorate(index, doc).catch(console.error);
  });
  const onOverlay = (e: Event) => {
    const { index } = (e as CustomEvent).detail as { index: number };
    const doc = docs.get(index) ?? view.renderer?.getContents?.().find((c) => c.index === index)?.doc;
    if (doc) void decorate(index, doc).catch(console.error);
  };
  view.addEventListener("create-overlay", onOverlay);
  // Not reader.registerEvent: the reader outlives this layer (one layer per opened book).
  const cssRef = plugin.app.workspace.on("css-change", () => {
    color = readAccent();
    void redecorateAll().catch(console.error);
  });

  const entries = (doc: Document): HitEntry[] => {
    const st = sections.get(doc);
    return st ? rectsOf(st) : [];
  };

  const dispose = () => {
    // No annotation cleanup: the overlayer is destroyed with the view (and addAnnotation rejects after close).
    disposed = true;
    off();
    view.removeEventListener("draw-annotation", onDraw);
    view.removeEventListener("relocate", onRelocate);
    view.removeEventListener("show-annotation", onShow);
    view.removeEventListener("create-overlay", onOverlay);
    plugin.app.workspace.offref(cssRef);
    docs.clear();
    closePopover();
  };
  return { dispose, entries };
}

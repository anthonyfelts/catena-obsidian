/**
 * Highlights in the reader: create from a selection or a verse, draw as foliate overlay
 * annotations, open/preview the note, and re-anchor notes whose stored range no longer matches.
 *
 * Coexistence with reference links (readerRefs): highlight annotation values are namespaced (see
 * highlightOverlay.ts) so the two layers never replace each other's drawings; highlights are
 * re-added after every reference (re)decoration of a section so they draw on top; and clicks,
 * hover and right-click are claimed by a capture-phase listener whenever ReaderView.layerAt says
 * a highlight is under the pointer (highlights are hit-tested first), so foliate's show-annotation
 * (which would report the most recently added entry, possibly a ref) never fires for them.
 */
import { MarkdownView, Menu, Notice, TFile } from "obsidian";
import type CatenaPlugin from "../main";
import { deepLink } from "../core/deeplink";
import { newObsidianId, notePath, patchFrontmatter, renderNote, shortTitleOf, type Highlight, type HLocation } from "../core/highlight";
import { bibleVerseKeys, bookVerseKeys } from "../core/highlightVerses";
import { hitsAt, type HitEntry, type Rect } from "../core/hittest";
import { bodyOf, rangeOf } from "../core/location";
import { locationsOfRange } from "../core/rangeLocations";
import { HighlightNoteMoved } from "../core/store";
import { bibleSourceLabel, effectiveRefs } from "../core/refsindex";
import {
  buildSectionText, isBibleNoteAnchor, locateQuote, rangeQuote, sameQuote, selectorForRange, type SectionText,
} from "../core/sectionText";
import type { Location } from "../core/types";
import { parseVerseKey, sectionVerses } from "../core/verses";
import type { HighlightColor } from "../settings";
import { addLookupItem } from "./dictLookup";
import { deleteHighlight } from "./deleteHighlight";
import { colorOf, drawHighlight, highlightValue, sectionSpan, type HlAnnotation } from "./highlightOverlay";
import type { ReaderView } from "./ReaderView";

export const HIGHLIGHT_COLORS: HighlightColor[] = ["yellow", "green", "blue", "pink", "purple"];
const HOVER_THROTTLE_MS = 50;

export type HighlightLayer = {
  /** Hit-test entries (client rects, iframe coordinates) of the highlights drawn in `doc`. */
  entries(doc: Document): HitEntry[];
  /** Re-add this section's highlight annotations so they sit above anything drawn since. */
  raise(index: number): void;
  createFromRange(index: number, doc: Document, range: Range, color: string, withNote: boolean): Promise<void>;
  highlightVerse(key: string, index: number, doc: Document, withNote: boolean): Promise<void>;
  /** Every highlight drawn under a point of `doc` (iframe client coordinates), topmost first. */
  highlightsAt(doc: Document, x: number, y: number): { path: string; h: Highlight }[];
  dispose(): void;
};

const p2 = (n: number) => String(n).padStart(2, "0");
const localStamp = (d: Date) =>
  `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`;
const linkLabel = (s: string) => s.replace(/[[\]]/g, (c) => (c === "[" ? "(" : ")")).replace(/\s+/g, " ").trim();

/** Menu label for a highlight: colour + start of the quote. */
export function highlightLabel(h: Pick<Highlight, "color" | "quote">): string {
  const q = h.quote.trim();
  return `${h.color} — “${q.length > 40 ? q.slice(0, 40).trimEnd() + "…" : q}”`;
}

export { shortTitleOf };

/** Open a highlight note: reuse a leaf showing it, else a split to the right; optionally put the cursor under `## Notes`. */
export async function openHighlightNote(plugin: CatenaPlugin, path: string, cursorToNotes: boolean): Promise<void> {
  const { workspace, vault } = plugin.app;
  const file = vault.getAbstractFileByPath(path);
  if (!(file instanceof TFile)) {
    new Notice(`Catena: highlight note ${path} not found.`);
    return;
  }
  let leaf = workspace.getLeavesOfType("markdown").find((l) => (l.view as MarkdownView).file?.path === path) ?? null;
  if (leaf) await workspace.revealLeaf(leaf);
  else {
    leaf = workspace.getLeaf("split", "vertical");
    await leaf.openFile(file, cursorToNotes ? { active: true, state: { mode: "source" } } : { active: true });
  }
  if (!cursorToNotes) return;
  workspace.setActiveLeaf(leaf, { focus: true });
  const view = leaf.view;
  if (!(view instanceof MarkdownView)) return;
  const ed = view.editor;
  const lines = ed.getValue().split(/\r?\n/);
  const i = lines.findIndex((l) => /^## Notes[ \t]*$/.test(l));
  if (i < 0) return;
  // never edit text here (writes go through SafeWriter): next line if it exists, else end of the heading
  ed.setCursor(i + 1 < lines.length ? { line: i + 1, ch: 0 } : { line: i, ch: lines[i].length });
  ed.focus();
}

/** One drawn annotation per distinct range (value); several highlights may share it. */
type Entry = { value: string; range: Range; rects: Rect[] };
type SectionState = { index: number; entries: Map<string, Entry>; dirty: boolean };
type Pending = { path: string; h: Highlight };

export function attachReaderHighlights(plugin: CatenaPlugin, reader: ReaderView): HighlightLayer {
  const view = reader.view;
  const info = reader.info;
  const bookId = reader.bookId;
  const bible = info.kind === "bible";
  const exclude = bible ? isBibleNoteAnchor : undefined;
  const shortTitle = shortTitleOf(info);
  const docs = new Map<number, Document>();
  const texts = new WeakMap<Document, SectionText>();
  const states = new WeakMap<Document, SectionState>();
  const tokens = new WeakMap<Document, number>();
  const wired = new WeakSet<Document>();
  /** annotations currently added, per section */
  const current = new Map<number, HlAnnotation[]>();
  /** annotation value -> highlight note paths drawn with it (identical ranges share one value) */
  const valueToPaths = new Map<string, string[]>();
  /** re-anchoring attempts this session (path + stored start + quote), so a failure is not retried in a loop */
  const attempted = new Set<string>();
  const pending = new Map<string, Pending>();
  const tries = new Map<string, number>();
  let scanning = false;
  let disposed = false;
  let hoverPath: string | null = null;
  let hoverProxy: HTMLElement | null = null;
  let lastMove = 0;

  const textOf = (doc: Document): SectionText | null => {
    let st = texts.get(doc);
    if (!st) {
      const body = bodyOf(doc);
      if (!body) return null;
      st = buildSectionText(body, exclude);
      texts.set(doc, st);
    }
    return st;
  };
  const safe = (p: unknown) => Promise.resolve(p).catch(() => undefined);
  const renderedDoc = (index: number) => view.renderer?.getContents?.().find((c) => c.index === index)?.doc;

  // ---- drawing -------------------------------------------------------------------------------

  const onDraw = (e: Event) => {
    const { draw, annotation, doc, range } = (e as CustomEvent).detail as {
      draw: (fn: ReturnType<typeof drawHighlight>, opts?: unknown) => void; annotation: HlAnnotation; doc: Document; range: Range;
    };
    const c = annotation?.catenaHl;
    if (!c) return;
    draw(drawHighlight(c.color));
    const st = states.get(doc);
    if (st && valueToPaths.has(annotation.value)) { st.entries.set(annotation.value, { value: annotation.value, range, rects: [] }); st.dirty = true; }
  };
  view.addEventListener("draw-annotation", onDraw);

  const markDirty = () => {
    for (const { doc } of view.renderer?.getContents?.() ?? []) { const st = states.get(doc); if (st) st.dirty = true; }
  };
  view.addEventListener("relocate", markDirty);

  const entries = (doc: Document): HitEntry[] => {
    const st = states.get(doc);
    if (!st) return [];
    if (st.dirty) {
      for (const en of st.entries.values()) {
        en.rects = Array.from(en.range.getClientRects()).map((r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom }));
      }
      st.dirty = false;
    }
    return Array.from(st.entries.values(), (en) => ({ id: en.value, rects: en.rects }));
  };

  const boundary = (doc: Document, body: Element, which: Location | "start" | "end"): Range | null => {
    if (which === "start" || which === "end") {
      const r = doc.createRange();
      r.selectNodeContents(body);
      r.collapse(which === "start");
      return r;
    }
    return rangeOf(doc, which, which);
  };

  const spanRange = (doc: Document, h: Highlight, index: number): Range | null => {
    const span = sectionSpan(h.start, h.end, index);
    const body = bodyOf(doc);
    if (!span || !body) return null;
    const a = boundary(doc, body, span.start);
    const b = boundary(doc, body, span.end);
    if (!a || !b) return null;
    const r = doc.createRange();
    try {
      r.setStart(a.startContainer, a.startOffset);
      r.setEnd(b.startContainer, b.startOffset);
    } catch { return null; }
    return r.collapsed ? null : r;
  };

  const render = async (index: number, doc: Document): Promise<void> => {
    const token = (tokens.get(doc) ?? 0) + 1;
    tokens.set(doc, token);
    wire(doc);
    // foliate attaches the overlayer right after emitting create-overlay
    await Promise.resolve();
    if (disposed || tokens.get(doc) !== token) return;
    const st = textOf(doc);
    const byValue = new Map<string, { paths: string[]; color: string }>();
    for (const { path, h } of plugin.highlights.forBook(bookId)) {
      if (index < h.start.spine || index > h.end.spine) continue;
      const range = spanRange(doc, h, index);
      if (h.start.spine === h.end.spine) {
        const ok = !!range && !!st && sameQuote(rangeQuote(st, range), h.quote);
        if (!ok) { if (h.status !== "orphaned") reanchor(path, h, index, doc); continue; }
        if (h.status === "orphaned" && !attempted.has(`ok\u0000${path}`)) {
          attempted.add(`ok\u0000${path}`);
          void setFields(path, { status: "ok" });
        }
      }
      if (!range) continue;
      let cfi: string;
      try { cfi = reader.cfiFor(index, range); } catch { continue; }
      const value = highlightValue(cfi);
      const color = colorOf(h.color, plugin.settings.colors);
      const g = byValue.get(value);
      if (g) { g.paths.push(path); g.color = color; } else byValue.set(value, { paths: [path], color });
    }
    for (const old of current.get(index) ?? []) valueToPaths.delete(old.value);
    const wanted: HlAnnotation[] = [];
    for (const [value, g] of byValue) {
      valueToPaths.set(value, g.paths);
      wanted.push({ value, catenaHl: { id: value, color: g.color } });
    }
    const keep = new Set(wanted.map((a) => a.value));
    const ss: SectionState = states.get(doc) ?? { index, entries: new Map(), dirty: true };
    states.set(doc, ss);
    for (const old of current.get(index) ?? []) {
      if (keep.has(old.value)) continue;
      ss.entries.delete(old.value);
      void safe(view.addAnnotation(old, true));
    }
    current.set(index, wanted);
    await Promise.all(wanted.map((a) => safe(view.addAnnotation(a))));
  };

  const raise = (index: number) => {
    if (disposed) return;
    for (const a of current.get(index) ?? []) void safe(view.addAnnotation(a));
  };

  let refreshTimer: number | undefined;
  const refresh = () => {
    window.clearTimeout(refreshTimer);
    refreshTimer = window.setTimeout(() => {
      if (disposed) return;
      for (const { index, doc } of view.renderer?.getContents?.() ?? []) void render(index, doc).catch(console.error);
    }, 50);
  };
  const offIndex = plugin.highlights.onChange((ids) => { if (ids.includes(bookId)) refresh(); });

  // ---- writes (all through SafeWriter) -------------------------------------------------------

  const movedReported = new Set<string>();
  const setFields = async (path: string, patch: Parameters<typeof patchFrontmatter>[1]): Promise<void> => {
    try {
      await plugin.writer.updateHighlight(path, (t) => patchFrontmatter(t, patch));
    } catch (e) {
      if (e instanceof HighlightNoteMoved) {
        if (!movedReported.has(path)) { movedReported.add(path); new Notice(`Catena: ${e.message}`); }
        return;
      }
      console.error("Catena: updating highlight failed", path, e);
    }
  };

  // ---- re-anchoring --------------------------------------------------------------------------

  const pointCfi = (index: number, doc: Document, loc: Location): string | undefined => {
    if (renderedDoc(index) !== doc) return undefined;
    const r = rangeOf(doc, loc, loc);
    if (!r) return undefined;
    try { return reader.cfiFor(index, r); } catch { return undefined; }
  };

  const anchorIn = (index: number, doc: Document, h: Highlight): { start: HLocation; end: HLocation } | null => {
    const body = bodyOf(doc);
    const href = view.book.sections[index]?.id;
    const st = renderedDoc(index) === doc ? textOf(doc) : body ? buildSectionText(body, exclude) : null;
    if (!body || !href || !st) return null;
    const got = locateQuote(st, { quote: h.quote, prefix: h.prefix, suffix: h.suffix }, body, index, href);
    if (!got) return null;
    const start: HLocation = { ...got.start }, end: HLocation = { ...got.end };
    const sc = pointCfi(index, doc, got.start), ec = pointCfi(index, doc, got.end);
    if (sc) start.cfi = sc;
    if (ec) end.cfi = ec;
    return { start, end };
  };

  function reanchor(path: string, h: Highlight, index: number, doc: Document): void {
    const key = `${path}\u0000${JSON.stringify(h.start)}\u0000${h.quote}`;
    if (attempted.has(key)) return;
    attempted.add(key);
    // a re-anchored range that still fails the check would otherwise re-anchor forever
    const n = (tries.get(path) ?? 0) + 1;
    tries.set(path, n);
    if (n > 2) return;
    // 1. the stored spine item
    const here = anchorIn(index, doc, h);
    if (here) { void setFields(path, here); return; }
    // 2. the whole book (one shared pass for every highlight waiting)
    pending.set(path, { path, h });
    void scanBook().catch(console.error);
  }

  async function scanBook(): Promise<void> {
    if (scanning) return;
    scanning = true;
    try {
      while (pending.size && !disposed) {
        const batch = [...pending.values()];
        pending.clear();
        const found = new Map<string, { start: HLocation; end: HLocation }>();
        const sections = view.book?.sections ?? [];
        for (let i = 0; i < sections.length && found.size < batch.length && !disposed; i++) {
          const doc = renderedDoc(i) ?? (await sections[i].createDocument?.().catch(() => undefined));
          if (!doc) continue;
          for (const p of batch) {
            if (found.has(p.path) || i === p.h.start.spine) continue;
            const got = anchorIn(i, doc, p.h);
            if (got) found.set(p.path, got);
          }
        }
        if (disposed) return;
        for (const p of batch) {
          const got = found.get(p.path);
          if (got) await setFields(p.path, got);
          else if (p.h.status === "ok") await setFields(p.path, { status: "orphaned" });
        }
      }
    } finally {
      scanning = false;
    }
  }

  // ---- creating ------------------------------------------------------------------------------

  const cmpIn = (doc: Document, point: Range) => (l: Location): number => {
    const r = rangeOf(doc, l, l);
    return r ? r.compareBoundaryPoints(Range.START_TO_START, point) : 1;
  };

  const versesOf = async (index: number, doc: Document, range: Range, start: Location, end: Location): Promise<string[]> => {
    if (bible) {
      if (!info.translationId) return [];
      const map = await plugin.store.versemap(info.translationId).catch(() => null);
      if (!map) return [];
      const a = range.cloneRange(); a.collapse(true);
      const b = range.cloneRange(); b.collapse(false);
      return bibleVerseKeys(map, sectionVerses(map, index), cmpIn(doc, a), cmpIn(doc, b));
    }
    const [rf, ov] = await Promise.all([
      plugin.store.refs(bookId).catch(() => null),
      plugin.store.overrides(bookId).catch(() => ({ overrides: [] })),
    ]);
    if (!rf) return [];
    const refs = effectiveRefs(rf.refs, ov.overrides).filter((r) => r.start.spine <= index && r.end.spine >= index);
    const cmp = (x: Location, y: Location): number => {
      if (x.spine !== y.spine) return x.spine - y.spine;
      const rx = rangeOf(doc, x, x), ry = rangeOf(doc, y, y);
      return rx && ry ? rx.compareBoundaryPoints(Range.START_TO_START, ry) : 0;
    };
    return bookVerseKeys(refs, start, end, cmp);
  };

  const sourceLabel = (verses: string[]): string => {
    if (bible) return bibleSourceLabel(shortTitle, verses);
    const toc = view.lastLocation?.tocItem?.label?.trim();
    return toc ? `${shortTitle}, ${toc}` : shortTitle;
  };

  const createFromRange = async (index: number, doc: Document, range: Range, color: string, withNote: boolean): Promise<void> => {
    const body = bodyOf(doc);
    const href = view.book.sections[index]?.id;
    const locs = body && href ? locationsOfRange(range, body, index, href) : null;
    const st = textOf(doc);
    if (!locs || !st) { new Notice("Catena: cannot highlight this selection."); return; }
    const sel = selectorForRange(st, range);
    if (!sel.quote.trim()) { new Notice("Catena: the selection has no text to highlight."); return; }
    const verses = await versesOf(index, doc, range, locs.start, locs.end);
    const start: HLocation = { ...locs.start }, end: HLocation = { ...locs.end };
    const sc = pointCfi(index, doc, locs.start), ec = pointCfi(index, doc, locs.end);
    if (sc) start.cfi = sc;
    if (ec) end.cfi = ec;
    const now = new Date();
    const h: Highlight = {
      id: newObsidianId(now, Math.random), bookId, bookTitle: shortTitle,
      translation: bible ? info.title : undefined,
      start, end, quote: sel.quote, prefix: sel.prefix, suffix: sel.suffix,
      color, origin: "obsidian", created: localStamp(now), verses, status: "ok",
    };
    const path = notePath(h, shortTitle);
    const link = `[${linkLabel(sourceLabel(verses))}](${deepLink(bookId, { loc: locs.start })})`;
    try {
      await plugin.writer.createNote(path, renderNote(h, link));
    } catch (e) {
      console.error("Catena: creating highlight failed", e);
      new Notice(`Catena: could not create the highlight note (${(e as Error).message}).`);
      return;
    }
    plugin.highlights.put(path, h);
    doc.getSelection()?.removeAllRanges();
    if (plugin.settings.lastHighlightColor !== color && (HIGHLIGHT_COLORS as string[]).includes(color)) {
      plugin.settings.lastHighlightColor = color as HighlightColor;
      void plugin.saveSettings().catch(console.error);
    }
    if (withNote) await openHighlightNote(plugin, path, true);
  };

  const highlightVerse = async (key: string, index: number, doc: Document, withNote: boolean): Promise<void> => {
    const v = parseVerseKey(key);
    const entry = v && info.translationId ? await plugin.store.verse(info.translationId, v.book, v.chapter, v.verse).catch(() => null) : null;
    if (!entry || entry.start.spine !== index || entry.end.spine !== index) {
      new Notice(`Catena: cannot highlight ${key} here.`);
      return;
    }
    const range = rangeOf(doc, entry.start, entry.end);
    if (!range) { new Notice(`Catena: cannot highlight ${key} here.`); return; }
    await createFromRange(index, doc, range, plugin.settings.lastHighlightColor, withNote);
  };

  // ---- pointer handling ----------------------------------------------------------------------

  const framePos = (doc: Document, x: number, y: number) => {
    const fr = (doc.defaultView?.frameElement as HTMLElement | null)?.getBoundingClientRect();
    return { x: (fr?.left ?? 0) + x, y: (fr?.top ?? 0) + y };
  };
  /** The topmost highlight annotation under the point, if highlights win there over refs. */
  const highlightAt = (doc: Document, x: number, y: number): { path: string; rect: Rect } | null => {
    const hit = reader.layerAt(doc, x, y);
    const path = hit && hit.name === "highlight" ? valueToPaths.get(hit.hit.id)?.[0] : undefined;
    return hit && path ? { path, rect: hit.hit.rect } : null;
  };
  const highlightsAt = (doc: Document, x: number, y: number): { path: string; h: Highlight }[] => {
    const out: { path: string; h: Highlight }[] = [];
    for (const value of hitsAt(entries(doc), x, y)) {
      for (const path of valueToPaths.get(value) ?? []) {
        const h = plugin.highlights.get(path);
        if (h && !out.some((o) => o.path === path)) out.push({ path, h });
      }
    }
    return out;
  };
  const hasSelection = (doc: Document) => { const s = doc.getSelection(); return !!s && !s.isCollapsed; };

  const endHover = () => {
    hoverPath = null;
    hoverProxy?.remove();
    hoverProxy = null;
  };

  const hover = (doc: Document, e: PointerEvent) => {
    const now = Date.now();
    if (now - lastMove < HOVER_THROTTLE_MS) return;
    lastMove = now;
    const hit = highlightAt(doc, e.clientX, e.clientY);
    if (!hit) { if (hoverPath) endHover(); return; }
    if (hit.path === hoverPath) return;
    endHover();
    hoverPath = hit.path;
    // page preview anchors to an element in the workspace: a transparent proxy over the highlight
    const cr = reader.contentEl.getBoundingClientRect();
    const tl = framePos(doc, hit.rect.left, hit.rect.top);
    const proxy = reader.contentEl.createDiv({ cls: "catena-hl-hover-proxy" });
    proxy.style.left = `${tl.x - cr.left}px`;
    proxy.style.top = `${tl.y - cr.top}px`;
    proxy.style.width = `${hit.rect.right - hit.rect.left}px`;
    proxy.style.height = `${hit.rect.bottom - hit.rect.top}px`;
    hoverProxy = proxy;
    const p = framePos(doc, e.clientX, e.clientY);
    const event = new MouseEvent("mouseover", { clientX: p.x, clientY: p.y, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, altKey: e.altKey });
    plugin.app.workspace.trigger("hover-link", {
      event, source: "catena", hoverParent: reader, targetEl: proxy, linktext: hit.path, sourcePath: "",
    });
  };

  const colorItems = (menu: Menu, title: (c: HighlightColor) => string, onPick: (c: HighlightColor) => void) => {
    for (const c of HIGHLIGHT_COLORS) menu.addItem((i) => i.setTitle(title(c)).setIcon("highlighter").onClick(() => onPick(c)));
  };

  /** Selection menu: Highlight (colour submenu when Obsidian offers one), Highlight + note. */
  const selectionMenu = (doc: Document, index: number, e: MouseEvent) => {
    const sel = doc.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return;
    const range = sel.getRangeAt(0).cloneRange();
    const run = (color: string, withNote: boolean) =>
      void createFromRange(index, doc, range, color, withNote).catch(console.error);
    const menu = new Menu();
    const last = plugin.settings.lastHighlightColor;
    menu.addItem((i) => {
      i.setTitle(`Highlight (${last})`).setIcon("highlighter").onClick(() => run(last, false));
    });
    let sub: Menu | null = null;
    menu.addItem((i) => {
      i.setTitle("Highlight colour").setIcon("palette");
      const setSubmenu = (i as unknown as { setSubmenu?: () => Menu }).setSubmenu;
      sub = setSubmenu ? setSubmenu.call(i) : null;
      if (!sub) i.setDisabled(true);
    });
    if (sub) colorItems(sub, (c) => c, (c) => run(c, false));
    else colorItems(menu, (c) => `Highlight ${c}`, (c) => run(c, false));
    menu.addItem((i) => i.setTitle("Highlight + note").setIcon("message-square").onClick(() => run(last, true)));
    addLookupItem(menu, plugin, range.toString());
    menu.addItem((i) => i.setTitle("Copy").setIcon("copy").onClick(() => void navigator.clipboard.writeText(range.toString())));
    menu.showAtPosition(framePos(doc, e.clientX, e.clientY));
  };

  /** Several highlights under the click: an "open" and a "delete" item each. */
  const chooseMenu = (doc: Document, hits: { path: string; h: Highlight }[], e: MouseEvent) => {
    const menu = new Menu();
    for (const { path, h } of hits) {
      menu.addItem((i) => i.setTitle(`Open highlight note: ${highlightLabel(h)}`).setIcon("file-text")
        .onClick(() => void openHighlightNote(plugin, path, false).catch(console.error)));
    }
    menu.addSeparator();
    for (const { path, h } of hits) {
      menu.addItem((i) => i.setTitle(`Delete highlight: ${highlightLabel(h)}`).setIcon("trash-2").onClick(() => void deleteHighlight(plugin, path)));
    }
    menu.showAtPosition(framePos(doc, e.clientX, e.clientY));
  };

  const highlightMenu = (doc: Document, path: string, e: MouseEvent) => {
    const menu = new Menu();
    menu.addItem((i) => i.setTitle("Open highlight note").setIcon("file-text").onClick(() => void openHighlightNote(plugin, path, false).catch(console.error)));
    menu.addItem((i) => i.setTitle("Add note").setIcon("message-square").onClick(() => void openHighlightNote(plugin, path, true).catch(console.error)));
    colorItems(menu, (c) => `Colour: ${c}`, (c) => void setFields(path, { color: c }));
    menu.addSeparator();
    menu.addItem((i) => i.setTitle("Delete highlight").setIcon("trash-2").onClick(() => void deleteHighlight(plugin, path)));
    menu.showAtPosition(framePos(doc, e.clientX, e.clientY));
  };

  function wire(doc: Document): void {
    if (wired.has(doc)) return;
    wired.add(doc);
    const index = () =>
      view.renderer?.getContents?.().find((c) => c.doc === doc)?.index ?? [...docs].find(([, d]) => d === doc)?.[0] ?? -1;
    // Capture phase on the document, before readerRefs and foliate's own click handler.
    // Real links (incl. footnote markers) always pass through; in Bibles the click goes on to the
    // verse menu, which lists the highlights at the point (bibleNav asks highlightsAt).
    doc.addEventListener("click", (e) => {
      if (e.button !== 0 || bible || hasSelection(doc)) return;
      if ((e.target as Element | null)?.closest?.("a[href]")) return;
      if (!highlightAt(doc, e.clientX, e.clientY)) return;
      const hits = highlightsAt(doc, e.clientX, e.clientY);
      if (!hits.length) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      endHover();
      if (hits.length === 1) void openHighlightNote(plugin, hits[0].path, false).catch(console.error);
      else chooseMenu(doc, hits, e);
    }, true);
    doc.addEventListener("contextmenu", (e) => {
      if (hasSelection(doc)) {
        const i = index();
        if (i < 0) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        selectionMenu(doc, i, e);
        return;
      }
      if (!highlightAt(doc, e.clientX, e.clientY)) return;
      const hits = highlightsAt(doc, e.clientX, e.clientY);
      if (!hits.length) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      endHover();
      if (hits.length === 1) highlightMenu(doc, hits[0].path, e);
      else chooseMenu(doc, hits, e);
    }, true);
    doc.addEventListener("pointermove", (e) => hover(doc, e));
    doc.addEventListener("pointerdown", endHover);
    doc.defaultView?.addEventListener("resize", () => { const st = states.get(doc); if (st) st.dirty = true; });
  }

  // foliate emits load before the overlayer exists; draw on create-overlay (or now, if it exists)
  const off = reader.onSectionLoad((index, doc) => {
    docs.set(index, doc);
    wire(doc);
    const ready = (view.renderer?.getContents?.() ?? []).find((c) => c.index === index) as { overlayer?: unknown } | undefined;
    if (ready?.overlayer) void render(index, doc).catch(console.error);
  });
  const onOverlay = (e: Event) => {
    const { index } = (e as CustomEvent).detail as { index: number };
    const doc = renderedDoc(index) ?? docs.get(index);
    if (doc) void render(index, doc).catch(console.error);
  };
  view.addEventListener("create-overlay", onOverlay);
  // No show-annotation handler: in books the capture listener above claims highlight clicks; in
  // Bibles the click must reach the verse menu instead of opening a note.

  return {
    entries,
    raise,
    createFromRange,
    highlightVerse,
    highlightsAt,
    dispose: () => {
      // No annotation cleanup: the overlayer dies with the view.
      disposed = true;
      window.clearTimeout(refreshTimer);
      off();
      offIndex();
      endHover();
      view.removeEventListener("draw-annotation", onDraw);
      view.removeEventListener("relocate", markDirty);
      view.removeEventListener("create-overlay", onOverlay);
      docs.clear();
    },
  };
}

/** EPUB reader view on vendored foliate-js. */
import { debounce, ItemView, Notice, setIcon, ViewStateResult, WorkspaceLeaf } from "obsidian";
import type CatenaPlugin from "../main";
import type { BookInfo, Location } from "../core/types";
import { parseVerseKey, type ReaderTarget } from "../core/deeplink";
import { bodyOf, rangeOf } from "../core/location";
import { locationOfPoint, locationsOfRange } from "../core/rangeLocations";
import { isNoteref } from "../core/footnotes";
import { footnoteAt, openFootnotePopup } from "./footnotePopup";
import { cachedSectionVerses, chapterAtPoint } from "../core/verses";
import { attachVerseMenu } from "./bibleNav";
import { attachReaderRefs, type RefLayer } from "./readerRefs";
import { attachReaderHighlights, type HighlightLayer } from "./readerHighlights";
import { layerAt } from "../core/hittest";
import { ensureFoliate, type FoliateView, type RelocateDetail, type SearchHit, type TocItem } from "./foliate";

export const VIEW_TYPE_READER = "catena-reader";

export type ReaderState = { bookId: string; position?: string };
export type ReaderSelection = { start: Location; end: Location; text: string; doc: Document; index: number; range: Range };

/** Targets handed from openReader to a view that is still loading its book. By tab: several can load one book at once. */
const pendingTargets = new WeakMap<WorkspaceLeaf, ReaderTarget>();

/**
 * Location at the start of foliate's visible range. `lastLocation` carries no section index
 * (view.js drops it), so it comes from the rendered doc that owns the range, falling back to
 * progress.js's `section.current`.
 */
export function visibleLocation(view: Pick<FoliateView, "lastLocation" | "renderer" | "book"> | undefined): Location | null {
  const range = view?.lastLocation?.range;
  if (!view || !range) return null;
  const doc = range.startContainer.ownerDocument;
  const contents = view.renderer?.getContents?.() ?? [];
  const index = contents.find((c) => c.doc === doc)?.index ?? contents[0]?.index ?? view.lastLocation?.section?.current;
  if (index == null || index < 0) return null;
  const body = doc && bodyOf(doc);
  const href = view.book?.sections[index]?.id;
  if (!body || !href) return null;
  return locationOfPoint(body, range.startContainer, range.startOffset, index, href);
}

/** Close a foliate view and free its book (object URLs); never throws. */
function disposeView(view: FoliateView | undefined): void {
  if (!view) return;
  const book = view.book;
  try { view.close(); } catch (e) { console.warn("Catena: foliate close", e); }
  try { view.remove(); } catch (e) { console.warn("Catena: foliate remove", e); }
  try { book?.destroy?.(); } catch (e) { console.warn("Catena: foliate book destroy", e); }
}

export class ReaderView extends ItemView {
  bookId = "";
  info!: BookInfo;
  view!: FoliateView;

  private lastCfi: string | undefined;
  /** Chapter at the top of the page in a Bible, for the tab title. */
  private chapter: string | null = null;
  private titleToken = 0;
  private readyPromise: Promise<void> = Promise.resolve();
  private loadToken = 0;
  private sectionCbs = new Set<(index: number, doc: Document) => void>();
  private relocateCbs = new Set<() => void>();
  private selectionCbs = new Set<() => void>();
  private host!: HTMLElement;
  private tocSelect!: HTMLSelectElement;
  private searchInput!: HTMLInputElement;
  private resultsEl!: HTMLElement;
  private statusEl!: HTMLElement;
  private flowAction: HTMLElement | null = null;
  private popover: HTMLElement | null = null;
  private searchToken = 0;
  private detachVerseMenu: (() => void) | null = null;
  private refs: RefLayer | null = null;
  /** Highlight overlay layer of the open book (null while loading). */
  highlights: HighlightLayer | null = null;
  private savePosition = debounce(() => this.persistPosition(), 1000, true);

  constructor(leaf: WorkspaceLeaf, private plugin: CatenaPlugin) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_READER;
  }

  getDisplayText(): string {
    const name = this.info?.name ?? this.info?.title ?? "Reader";
    return this.chapter ? `${this.chapter} ${name}` : name;
  }

  getIcon(): string {
    return "book-open";
  }

  getState(): Record<string, unknown> {
    const state: ReaderState = { bookId: this.bookId };
    const pos = this.view?.lastLocation?.cfi ?? this.lastCfi;
    if (pos) state.position = pos;
    return state;
  }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    const s = (state ?? {}) as Partial<ReaderState>;
    if (typeof s.bookId === "string" && s.bookId && s.bookId !== this.bookId) {
      const info = (await this.plugin.store.books()).find((b) => b.bookId === s.bookId);
      if (info) {
        this.bookId = info.bookId;
        this.info = info;
        this.lastCfi = s.position;
        this.chapter = null;
        this.titleToken++;
        this.readyPromise = this.loadBook(info, s.position);
      } else {
        pendingTargets.delete(this.leaf);
        this.showMessage(`Catena: unknown book "${s.bookId}".`);
      }
    }
    await super.setState(state, result);
  }

  /** Resolves once the current book is open and positioned. */
  whenReady(): Promise<void> {
    return this.readyPromise;
  }

  async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.contentEl.addClass("catena-reader");
    const bar = this.contentEl.createDiv({ cls: "catena-reader-toolbar" });
    const prev = bar.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Previous" } });
    setIcon(prev, "chevron-left");
    prev.onclick = () => this.view?.goLeft();
    const next = bar.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Next" } });
    setIcon(next, "chevron-right");
    next.onclick = () => this.view?.goRight();
    this.tocSelect = bar.createEl("select", { cls: "dropdown catena-reader-toc" });
    this.tocSelect.onchange = () => {
      const href = this.tocSelect.value;
      if (href) void this.view?.goTo(href);
    };
    this.searchInput = bar.createEl("input", {
      type: "search", cls: "catena-reader-search", attr: { placeholder: "Search book…" },
    });
    this.searchInput.onkeydown = (e) => {
      if (e.key === "Enter") void this.runSearch(this.searchInput.value.trim());
      else if (e.key === "Escape") this.clearSearch();
    };
    this.searchInput.addEventListener("search", () => {
      if (!this.searchInput.value) this.clearSearch();
    });
    this.statusEl = bar.createSpan({ cls: "catena-reader-status" });
    this.resultsEl = this.contentEl.createDiv({ cls: "catena-reader-results is-hidden" });
    this.host = this.contentEl.createDiv({ cls: "catena-reader-host" });

    this.addAction("copy-plus", "Open another tab here", () => void this.duplicate().catch(console.error));
    this.addAction("plus", "Larger text", () => this.changeFontSize(10));
    this.addAction("minus", "Smaller text", () => this.changeFontSize(-10));
    this.flowAction = this.addAction("book-open", "Toggle scrolled/paginated", () => this.toggleFlow());
    this.updateFlowIcon();

    this.registerEvent(this.app.workspace.on("css-change", () => this.applyStyles()));
    this.registerDomEvent(this.contentEl, "keydown", (e) => this.onKey(e));
    this.registerDomEvent(document, "pointerdown", (e) => {
      if (this.popover && !this.popover.contains(e.target as Node)) this.closePopover();
    });
  }

  async onClose(): Promise<void> {
    this.loadToken++;
    this.searchToken++;
    try { this.savePosition.run(); } catch (e) { console.error(e); }
    this.closePopover();
    this.detachLayers();
    this.detachVerseMenu?.();
    this.detachVerseMenu = null;
    disposeView(this.view);
  }

  private showMessage(text: string): void {
    this.host?.empty();
    this.host?.createDiv({ cls: "catena-reader-message", text });
  }

  private async loadBook(info: BookInfo, position?: string): Promise<void> {
    const token = ++this.loadToken;
    this.showMessage("Loading…");
    try {
      const [bytes] = await Promise.all([this.plugin.io.readBinary(info.epubPath), ensureFoliate()]);
      if (token !== this.loadToken) return;
      const file = new File([bytes], `${info.bookId}.epub`, { type: "application/epub+zip" });
      this.detachLayers();
      disposeView(this.view);
      const view = document.createElement("foliate-view") as FoliateView;
      this.view = view;
      this.host.empty();
      this.host.appendChild(view);
      view.addEventListener("load", (e) => this.onSectionLoaded((e as CustomEvent).detail));
      view.addEventListener("relocate", (e) => this.handleRelocate((e as CustomEvent<RelocateDetail>).detail));
      view.addEventListener("link", (e) => this.onLink(e as CustomEvent));
      await view.open(file);
      if (token !== this.loadToken) {
        disposeView(view);
        return;
      }
      view.renderer.setAttribute("flow", this.plugin.settings.readerFlow);
      this.applyStyles();
      this.buildToc(view.book.toc ?? []);

      this.detachVerseMenu?.();
      this.detachVerseMenu = info.kind === "bible" ? attachVerseMenu(this.plugin, this) : null;
      this.detachLayers();
      // highlights first: their capture-phase listeners must run before the ref layer's
      this.highlights = attachReaderHighlights(this.plugin, this);
      this.refs = info.kind === "bible" ? null : attachReaderRefs(this.plugin, this, {
        yieldAt: (doc, x, y) => this.layerAt(doc, x, y)?.name === "highlight",
        afterDecorate: (index) => this.highlights?.raise(index),
      });

      const target = pendingTargets.get(this.leaf);
      pendingTargets.delete(this.leaf);
      const remembered = position ?? this.plugin.positions[info.bookId];
      if (target && (await this.goTo(target))) return;
      await view.init({ lastLocation: remembered, showTextStart: true });
    } catch (e) {
      console.error("Catena reader:", e);
      pendingTargets.delete(this.leaf);
      if (token === this.loadToken) this.showMessage(`Could not open ${info.epubPath}: ${(e as Error).message}`);
    }
  }

  private detachLayers(): void {
    try { this.refs?.dispose(); } catch (e) { console.error(e); }
    try { this.highlights?.dispose(); } catch (e) { console.error(e); }
    this.refs = null;
    this.highlights = null;
  }

  /** Which overlay layer is under a point of `doc` (iframe client coordinates); highlights win over refs. */
  layerAt(doc: Document, x: number, y: number) {
    return layerAt([
      { name: "highlight" as const, entries: this.highlights?.entries(doc) ?? [] },
      { name: "ref" as const, entries: this.refs?.entries(doc) ?? [] },
    ], x, y);
  }

  // ---- API used by later tasks -------------------------------------------------------------

  /** Navigate to a deep-link target; resolves to false when it cannot be resolved. */
  async goTo(target: ReaderTarget): Promise<boolean> {
    const view = this.view;
    if (!view?.book) return false;
    if (target.cfi) return (await view.goTo(target.cfi)) != null;
    if (target.href) return this.goToHref(target.href);
    if (target.loc) return this.goToLocation(target.loc);
    if (target.verse) {
      const v = parseVerseKey(target.verse);
      if (!v || this.info.kind !== "bible" || !this.info.translationId) {
        new Notice(`Catena: cannot show ${target.verse} in ${this.info.title}.`);
        return false;
      }
      const entry = await this.plugin.store.verse(this.info.translationId, v.book, v.chapter, v.verse).catch(() => null);
      if (!entry) {
        new Notice(`Catena: ${target.verse} not found in ${this.info.title}.`);
        return false;
      }
      return this.goToLocation(entry.start);
    }
    return false;
  }

  /** Register a callback for each section document foliate renders (also called for the current one). */
  onSectionLoad(cb: (index: number, doc: Document) => void): () => void {
    this.sectionCbs.add(cb);
    for (const { index, doc } of this.view?.renderer?.getContents?.() ?? []) {
      try { cb(index, doc); } catch (e) { console.error(e); }
    }
    return () => this.sectionCbs.delete(cb);
  }

  /** Called when the visible position changes; returns a disposer. */
  onRelocate(cb: () => void): () => void {
    this.relocateCbs.add(cb);
    return () => this.relocateCbs.delete(cb);
  }

  /** Called when the text selection in a rendered section changes; returns a disposer. */
  onSelectionChange(cb: () => void): () => void {
    this.selectionCbs.add(cb);
    return () => this.selectionCbs.delete(cb);
  }

  /** Location at the start of the visible text. */
  currentLocation(): Location | null {
    return visibleLocation(this.view);
  }

  /** The non-empty text selection in the rendered section, as Locations. */
  selection(): ReaderSelection | null {
    for (const { index, doc } of this.view?.renderer?.getContents?.() ?? []) {
      const sel = doc.getSelection();
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed) continue;
      const range = sel.getRangeAt(0);
      const body = bodyOf(doc);
      const href = this.view.book.sections[index]?.id;
      if (!body || !href) continue;
      const locs = locationsOfRange(range, body, index, href);
      if (locs) return { ...locs, text: range.toString(), doc, index, range: range.cloneRange() };
    }
    return null;
  }

  cfiFor(index: number, range: Range): string {
    return this.view.getCFI(index, range);
  }

  /** Range in the currently rendered document of section `index`; null if not rendered/resolvable. */
  rangeFor(index: number, start: Location, end: Location): Range | null {
    const c = this.view?.renderer?.getContents?.().find((x) => x.index === index);
    return c ? rangeOf(c.doc, start, end) : null;
  }

  // ---- navigation helpers ------------------------------------------------------------------

  private sectionIndex(href: string, spineHint?: number): number {
    const sections = this.view.book.sections;
    const norm = (s: string) => { try { return decodeURI(s); } catch { return s; } };
    if (spineHint != null && sections[spineHint] && norm(sections[spineHint].id) === norm(href)) return spineHint;
    const i = sections.findIndex((s) => norm(s.id) === norm(href));
    return i >= 0 ? i : spineHint != null && sections[spineHint] ? spineHint : -1;
  }

  private async goToHref(href: string): Promise<boolean> {
    const resolved = this.view.book.resolveHref(href);
    if (resolved && resolved.index >= 0) return (await this.view.goTo(href)) != null;
    const [path, frag] = href.split("#");
    const index = this.sectionIndex(path);
    if (index < 0) return false;
    await this.view.renderer.goTo({
      index,
      anchor: (doc) => (frag ? doc.getElementById(decodeURIComponent(frag)) : null) ?? 0,
    });
    return true;
  }

  private async goToLocation(loc: Location): Promise<boolean> {
    const index = this.sectionIndex(loc.href, loc.spine);
    if (index < 0) return false;
    await this.view.renderer.goTo({ index, anchor: (doc) => rangeOf(doc, loc, loc) ?? 0 });
    return true;
  }

  // ---- events ------------------------------------------------------------------------------

  private onSectionLoaded({ doc, index }: { doc: Document; index: number }): void {
    doc.addEventListener("keydown", (e) => this.onKey(e));
    doc.addEventListener("pointerdown", () => this.closePopover());
    doc.addEventListener("selectionchange", () => this.emit(this.selectionCbs));
    for (const cb of this.sectionCbs) {
      try { cb(index, doc); } catch (e) { console.error(e); }
    }
  }

  private emit(cbs: Set<() => void>): void {
    for (const cb of cbs) {
      try { cb(); } catch (e) { console.error(e); }
    }
  }

  private handleRelocate(detail: RelocateDetail): void {
    this.lastCfi = detail.cfi;
    this.emit(this.relocateCbs);
    this.savePosition();
    void this.updateTitle().catch(console.error);
    const href = detail.tocItem?.href;
    if (href && Array.from(this.tocSelect.options).some((o) => o.value === href)) this.tocSelect.value = href;
    if (typeof detail.fraction === "number" && !this.statusEl.dataset.search) {
      this.statusEl.setText(`${Math.round(detail.fraction * 100)}%`);
    }
  }

  /** Keep the tab title on the chapter being read (Bibles only). */
  private async updateTitle(): Promise<void> {
    if (this.info?.kind !== "bible") return;
    const token = ++this.titleToken;
    const range = this.view?.lastLocation?.range;
    const loc = this.currentLocation();
    const doc = range?.startContainer.ownerDocument;
    if (!range || !loc || !doc) return;
    const map = await this.plugin.store.versemap(this.info.translationId ?? this.bookId);
    if (token !== this.titleToken) return;
    const chapter = chapterAtPoint(cachedSectionVerses(map, loc.spine), (l) => {
      const r = rangeOf(doc, l, l);
      return r ? r.compareBoundaryPoints(Range.START_TO_START, range) : 1;
    });
    if (!chapter || chapter === this.chapter) return; // front matter has no verses: keep the last one
    this.chapter = chapter;
    // not in Obsidian's public types: redraws the tab header, and the title above the page
    (this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
    (this as unknown as { titleEl?: HTMLElement }).titleEl?.setText(this.getDisplayText());
  }

  /** Open this book in another tab, at the same place. */
  async duplicate(): Promise<void> {
    const state = this.getState();
    if (!state.bookId) return;
    const { workspace } = this.plugin.app;
    const leaf = workspace.getLeaf("tab");
    await leaf.setViewState({ type: VIEW_TYPE_READER, state, active: true });
    await workspace.revealLeaf(leaf);
  }

  private async persistPosition(): Promise<void> {
    if (!this.bookId || !this.lastCfi) return;
    if (this.plugin.positions[this.bookId] === this.lastCfi) return;
    this.plugin.positions[this.bookId] = this.lastCfi;
    await this.plugin.savePluginData();
  }

  private onKey(e: KeyboardEvent): void {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    if (e.key === "Escape") this.closePopover();
    if (this.view?.renderer?.scrolled) return;
    if (e.key === "ArrowLeft") { e.preventDefault(); void this.view.goLeft(); }
    else if (e.key === "ArrowRight") { e.preventDefault(); void this.view.goRight(); }
  }

  private onLink(e: CustomEvent): void {
    const { a, href } = e.detail as { a: HTMLAnchorElement; href: string };
    if (!isNoteref(a)) return;
    e.preventDefault(); // cancels foliate's navigation
    void this.showFootnote(a, href);
  }

  // ---- footnotes ---------------------------------------------------------------------------

  private async showFootnote(a: HTMLAnchorElement, href: string): Promise<void> {
    try {
      const book = this.view.book;
      const paras = await footnoteAt(book, href, async (index) =>
        this.view.renderer.getContents().find((c) => c.index === index)?.doc ?? book.sections[index].createDocument?.());
      if (!paras.length) return void this.view.goTo(href);
      this.closePopover();
      // the link's rect is relative to its iframe
      const fr = (a.ownerDocument.defaultView?.frameElement as HTMLElement | null)?.getBoundingClientRect();
      const lr = a.getBoundingClientRect();
      const at = { left: (fr?.left ?? 0) + lr.left, bottom: (fr?.top ?? 0) + lr.bottom };
      this.popover = openFootnotePopup(this.contentEl, at, paras, () => {
        this.closePopover();
        void this.view.goTo(href);
      });
    } catch (err) {
      console.error("Catena footnote:", err);
    }
  }

  private closePopover(): void {
    this.popover?.remove();
    this.popover = null;
  }

  // ---- appearance --------------------------------------------------------------------------

  private css(): string {
    const cs = getComputedStyle(document.body);
    const v = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
    const dark = document.body.classList.contains("theme-dark");
    const bg = v("--background-primary", dark ? "#1e1e1e" : "#ffffff");
    const fg = v("--text-normal", dark ? "#dcddde" : "#222222");
    const accent = v("--text-accent", dark ? "#8ab4f8" : "#1a5fb4");
    const sel = v("--text-selection", dark ? "rgba(138,180,248,0.35)" : "rgba(26,95,180,0.25)");
    const size = this.plugin.settings.readerFontSize;
    return `
html { color-scheme: ${dark ? "dark" : "light"}; background: ${bg} !important; }
body { background: ${bg} !important; color: ${fg} !important; font-size: ${size}% !important; }
${dark ? `body * { color: inherit !important; }` : ""}
a:any-link, a:any-link * { color: ${accent} !important; }
::selection { background: ${sel}; }
img, svg, video { max-width: 100%; height: auto; }
${dark ? `img { background-color: #fff !important; }` : ""}
`;
  }

  private applyStyles(): void {
    this.view?.renderer?.setStyles?.(this.css());
  }

  private async changeFontSize(delta: number): Promise<void> {
    const s = this.plugin.settings;
    s.readerFontSize = Math.max(50, Math.min(300, s.readerFontSize + delta));
    await this.plugin.saveSettings();
    this.applyStyles();
  }

  private async toggleFlow(): Promise<void> {
    const s = this.plugin.settings;
    s.readerFlow = s.readerFlow === "scrolled" ? "paginated" : "scrolled";
    await this.plugin.saveSettings();
    this.view?.renderer?.setAttribute("flow", s.readerFlow);
    this.updateFlowIcon();
  }

  private updateFlowIcon(): void {
    if (!this.flowAction) return;
    const paginated = this.plugin.settings.readerFlow === "paginated";
    setIcon(this.flowAction, paginated ? "book-open" : "scroll-text");
    this.flowAction.setAttribute("aria-label", paginated ? "Paginated (switch to scrolled)" : "Scrolled (switch to paginated)");
  }

  // ---- TOC ---------------------------------------------------------------------------------

  private buildToc(toc: TocItem[]): void {
    this.tocSelect.empty();
    this.tocSelect.createEl("option", { text: "Contents", value: "" });
    const walk = (items: TocItem[], depth: number) => {
      for (const item of items) {
        if (item.href) {
          this.tocSelect.createEl("option", {
            text: `${"  ".repeat(depth)}${(item.label ?? "").trim() || item.href}`,
            value: item.href,
          });
        }
        if (item.subitems?.length) walk(item.subitems, depth + 1);
      }
    };
    walk(toc, 0);
    this.tocSelect.toggleClass("is-hidden", toc.length === 0);
  }

  // ---- search ------------------------------------------------------------------------------

  private clearSearch(): void {
    this.searchToken++;
    this.view?.clearSearch?.();
    this.resultsEl.empty();
    this.resultsEl.addClass("is-hidden");
    delete this.statusEl.dataset.search;
    this.statusEl.setText("");
  }

  private async runSearch(query: string): Promise<void> {
    this.clearSearch();
    if (!query || !this.view?.book) return;
    const token = this.searchToken;
    this.statusEl.dataset.search = "1";
    this.statusEl.setText("Searching…");
    this.resultsEl.removeClass("is-hidden");
    const head = this.resultsEl.createDiv({ cls: "catena-reader-results-head" });
    const count = head.createSpan({ text: "" });
    const close = head.createEl("button", { cls: "clickable-icon", attr: { "aria-label": "Close search" } });
    setIcon(close, "x");
    close.onclick = () => this.clearSearch();
    const list = this.resultsEl.createDiv({ cls: "catena-reader-results-list" });
    let total = 0;
    const addHit = (hit: SearchHit, parent: HTMLElement) => {
      const row = parent.createDiv({ cls: "catena-reader-result" });
      row.createSpan({ text: hit.excerpt.pre });
      row.createEl("mark", { text: hit.excerpt.match });
      row.createSpan({ text: hit.excerpt.post });
      row.onclick = () => void this.view.goTo(hit.cfi);
      total++;
    };
    const iter = this.view.search({ query });
    try {
      for await (const ev of iter) {
        if (token !== this.searchToken) { await iter.return(undefined); return; }
        if (ev === "done") break;
        if ("progress" in ev) this.statusEl.setText(`Searching… ${Math.round(ev.progress * 100)}%`);
        else if ("subitems" in ev) {
          const group = list.createDiv({ cls: "catena-reader-result-group" });
          if (ev.label) group.createDiv({ cls: "catena-reader-result-label", text: ev.label });
          for (const hit of ev.subitems) addHit(hit, group);
        } else if ("cfi" in ev) addHit(ev, list);
        count.setText(`${total} result${total === 1 ? "" : "s"} for “${query}”`);
      }
    } catch (e) {
      console.error("Catena search:", e);
    }
    if (token !== this.searchToken) return;
    count.setText(`${total} result${total === 1 ? "" : "s"} for “${query}”`);
    this.statusEl.setText("");
    delete this.statusEl.dataset.search;
  }
}

/** Open (or reuse) a reader for `bookId`, optionally at `target`. */
/** Tabs showing `bookId`, the last used first. */
export function readerLeaves(plugin: CatenaPlugin, bookId: string): WorkspaceLeaf[] {
  const { workspace } = plugin.app;
  const recent = workspace.getMostRecentLeaf();
  // activeTime is not in Obsidian's public types
  const used = (l: WorkspaceLeaf) => (l === recent ? Infinity : (l as unknown as { activeTime?: number }).activeTime ?? 0);
  return workspace.getLeavesOfType(VIEW_TYPE_READER)
    .filter((l) => l.getViewState().state?.bookId === bookId)
    .sort((a, b) => (used(a) === used(b) ? 0 : used(b) - used(a)));
}

export async function openReader(
  plugin: CatenaPlugin, bookId: string, target?: ReaderTarget, newLeaf = false,
): Promise<ReaderView> {
  const { workspace } = plugin.app;
  const info = (await plugin.store.books()).find((b) => b.bookId === bookId);
  if (!info) {
    new Notice(`Catena: unknown book "${bookId}".`);
    throw new Error(`unknown book ${bookId}`);
  }
  if (!newLeaf) {
    for (const leaf of readerLeaves(plugin, bookId)) {
      await leaf.loadIfDeferred?.();
      const v = leaf.view;
      if (v instanceof ReaderView && v.bookId === bookId) {
        await workspace.revealLeaf(leaf);
        await v.whenReady();
        if (target) await v.goTo(target);
        return v;
      }
    }
  }
  const leaf = workspace.getLeaf("tab");
  if (target) pendingTargets.set(leaf, target);
  await leaf.setViewState({ type: VIEW_TYPE_READER, state: { bookId }, active: true });
  await workspace.revealLeaf(leaf);
  const v = leaf.view;
  if (!(v instanceof ReaderView)) throw new Error("Catena: reader view did not open");
  await v.whenReady();
  return v;
}

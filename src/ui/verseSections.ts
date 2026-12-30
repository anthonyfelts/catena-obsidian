/** Verse sections shared by the study-page rows and the verse panel (data per chapter + renderers). */
import { Notice } from "obsidian";
import type CatenaPlugin from "../main";
import { noteName } from "../core/canon";
import { isGuessed, type BookCites } from "../core/refsindex";
import { buildChapterCites, type ChapterCite } from "../core/studyRows";
import { groupCitesByBook, page, PAGE_SIZE } from "../core/versePanel";
import type { StudyNote, Target } from "../core/types";
import { openReader } from "./ReaderView";
import { ordered } from "../core/order";
import { DICTIONARIES, DICTIONARY_NAMES, type DictCite, type DictionaryId } from "../core/dictionary";
import { wantsNewTab } from "./newTab";

export type NoteItem = StudyNote & { bibleId: string; source: string };
export type XrefItem = { target: Target; label: string };

export type PageData = {
  cites: Map<string, ChapterCite[]>;
  notes: Record<string, NoteItem[]>;
  xrefs: Record<string, XrefItem[]>;
  titles: Map<string, string>;
  dict: Map<string, (DictCite & { dict: DictionaryId })[]>;
};

const pageCache = new Map<string, { version: number; data: Promise<PageData> }>();

/** Per-chapter maps, built once per (store version, chapter) and shared by every verse row. */
export function pageData(plugin: CatenaPlugin, book: string, chapter: number): Promise<PageData> {
  const store = plugin.store;
  const key = `${book} ${chapter}`;
  const hit = pageCache.get(key);
  if (hit && hit.version === store.version) return hit.data;
  const data = (async (): Promise<PageData> => {
    const infos = await store.books();
    const titles = new Map(infos.map((b) => [b.bookId, b.name ?? b.title]));
    const books: BookCites[] = [];
    for (const b of infos) {
      if (b.kind !== "book") continue;
      try {
        const [refs, cites, overrides] = await Promise.all([store.refs(b.bookId), store.cites(b.bookId), store.overrides(b.bookId)]);
        books.push({ bookId: b.bookId, cites, refs: refs.refs, overrides: overrides.overrides });
      } catch { /* book without a refs index */ }
    }
    const prefix = `${key}:`;
    const notes: Record<string, NoteItem[]> = {};
    for (const set of await store.studyNoteSets().catch(() => [])) {
      for (const [k, arr] of Object.entries(set.notes)) {
        if (k.startsWith(prefix)) (notes[k] ??= []).push(...arr.map((n) => ({ ...n, bibleId: set.bibleId, source: set.source })));
      }
    }
    const xrefs: Record<string, XrefItem[]> = {};
    for (const [k, arr] of Object.entries(await store.xrefs().catch(() => ({} as Record<string, XrefItem[]>)))) {
      if (k.startsWith(prefix)) xrefs[k] = arr;
    }
    const dict: PageData["dict"] = new Map();
    for (const id of DICTIONARIES) {
      for (const [k, arr] of Object.entries((await store.dictCites(id, book).catch(() => null)) ?? {})) {
        if (k.startsWith(prefix) && arr.length) dict.set(k, [...(dict.get(k) ?? []), ...arr.map((c) => ({ ...c, dict: id }))]);
      }
    }
    return { cites: buildChapterCites(books, book, chapter), notes, xrefs, titles, dict };
  })();
  pageCache.set(key, { version: store.version, data });
  data.catch(() => pageCache.delete(key));
  return data;
}


export async function renderHighlights(plugin: CatenaPlugin, panel: HTMLElement, key: string): Promise<void> {
  const s = await plugin.store.settings().catch(() => null);
  for (const { path, h } of plugin.highlights.forVerse(key)) {
    const item = panel.createDiv({ cls: "catena-sp-item" });
    item.createDiv({ cls: "catena-sp-quote", text: `“${h.quote.trim()}”` });
    const tr = h.translation ? (s?.translations[h.translation] ?? h.translation) : h.bookTitle;
    const meta = item.createDiv({ cls: "catena-sp-meta" });
    meta.createSpan({ text: `${tr} · ${h.origin} · ` });
    const a = meta.createEl("a", { text: "Open note", cls: "internal-link", attr: { "data-href": path, href: path } });
    a.onclick = (e) => {
      e.preventDefault();
      void plugin.app.workspace.openLinkText(path, "", false);
    };
  }
}

/** Is this Cited in source folded up (remembered in settings, applies everywhere)? */
function isCollapsed(plugin: CatenaPlugin, source: string): boolean {
  return plugin.settings?.collapsedSources?.includes(source) ?? false;
}

function rememberCollapsed(plugin: CatenaPlugin, source: string, collapsed: boolean): void {
  const s = plugin.settings;
  if (!s) return;
  const rest = (s.collapsedSources ?? []).filter((x) => x !== source);
  s.collapsedSources = collapsed ? [...rest, source] : rest;
  void plugin.saveSettings?.().catch(console.error);
}

/**
 * One titled, paged, collapsible group of cites; `drawItem` renders a single item into `list`.
 * `source` keys the remembered collapsed state. A collapsed group draws nothing until expanded.
 */
export function renderGroup<T>(
  plugin: CatenaPlugin,
  panel: HTMLElement,
  source: string,
  title: string,
  items: readonly T[],
  drawItem: (list: HTMLElement, it: T) => void,
): void {
  const g = panel.createDiv({ cls: "catena-sp-group" });
  const head = g.createDiv({ cls: "catena-sp-group-head", attr: { role: "button", tabindex: "0" } });
  head.createSpan({ cls: "catena-sp-group-chevron", attr: { "aria-hidden": "true" } });
  head.createDiv({ cls: "catena-sp-group-title", text: title });
  head.createSpan({ cls: "catena-sp-group-count", text: `(${items.length})` });
  const body = g.createDiv({ cls: "catena-sp-group-body" });

  let filled = false;
  const fill = () => {
    if (filled) return;
    filled = true;
    const list = body.createDiv();
    let k = 0;
    const first = page(items, PAGE_SIZE, k);
    for (const it of first.items) drawItem(list, it);
    if (first.remaining > 0) {
      const more = body.createEl("button", { text: `Show more (${first.remaining})`, cls: "catena-sp-more" });
      more.onclick = () => {
        const next = page(items, PAGE_SIZE, ++k);
        for (const it of next.items) drawItem(list, it);
        if (next.remaining > 0) more.setText(`Show more (${next.remaining})`);
        else more.remove();
      };
    }
  };
  const show = (collapsed: boolean) => {
    g.classList.toggle("is-collapsed", collapsed);
    head.setAttribute("aria-expanded", String(!collapsed));
    body.hidden = collapsed;
    if (!collapsed) fill();
  };
  const toggle = () => {
    const collapsed = !g.classList.contains("is-collapsed");
    show(collapsed);
    rememberCollapsed(plugin, source, collapsed);
  };
  head.onclick = toggle;
  head.onkeydown = (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    toggle();
  };
  show(isCollapsed(plugin, source));
}

export function renderCites(plugin: CatenaPlugin, panel: HTMLElement, data: PageData, key: string): void {
  const groups = groupCitesByBook(data.cites.get(key) ?? []);
  for (const [bookId, items] of groups) {
    renderGroup(plugin, panel, `book:${bookId}`, data.titles.get(bookId) ?? bookId, items, (list, { ref }) => {
      const item = list.createDiv({ cls: "catena-sp-item catena-sp-cite" });
      if (isGuessed(ref)) item.addClass("is-guessed");
      const link = item.createEl("a", { text: ref.label, cls: "catena-sp-cite-label", attr: { href: "#" } });
      link.onclick = (e) => {
        e.preventDefault();
        void openReader(plugin, bookId, { loc: ref.start }, wantsNewTab(e)).catch(console.error);
      };
      if (isGuessed(ref)) item.createSpan({ text: " ?", cls: "catena-sp-guess", attr: { title: "Guessed reference (no explicit book name)" } });
      if (ref.snippet) item.createDiv({ cls: "catena-sp-snippet", text: ref.snippet });
    });
  }
  for (const id of ordered(DICTIONARIES, plugin.settings?.dictionaryOrder)) {
    const dict = (data.dict?.get(key) ?? []).filter((c) => c.dict === id);
    if (!dict.length) continue;
    // Anchor's key is from when it was the only one: folded groups stay folded
    renderGroup(plugin, panel, id === "abd" ? "dictionary" : `dictionary:${id}`, DICTIONARY_NAMES[id], dict, (list, c) => {
      const item = list.createDiv({ cls: "catena-sp-item catena-sp-cite" });
      const link = item.createEl("a", { text: c.label, cls: "catena-sp-cite-label", attr: { href: "#" } });
      link.onclick = (e) => {
        e.preventDefault();
        void import("./DictionaryPanel").then((m) => m.revealDictionaryPanel(plugin, { dict: id, id: c.id, block: c.block, start: c.start, end: c.end })).catch(console.error);
      };
      if (c.snippet) item.createDiv({ cls: "catena-sp-snippet", text: c.snippet });
    });
  }
}

export async function renderNotes(plugin: CatenaPlugin, panel: HTMLElement, data: PageData, key: string): Promise<void> {
  const v = key.match(/^(.+) (\d+):(\d+)$/);
  for (const n of data.notes[key] ?? []) {
    const item = panel.createDiv({ cls: "catena-sp-item" });
    item.createDiv({ cls: "catena-sp-meta", text: n.source });
    const e = v ? await plugin.store.verse(n.bibleId, v[1], Number(v[2]), Number(v[3])).catch(() => null) : null;
    if (e) item.createDiv({ cls: "catena-sp-verse", text: e.text.trim() });
    if (n.label) item.createDiv({ cls: "catena-sp-note-label", text: n.label });
    item.createDiv({ cls: "catena-sp-snippet", text: n.preview });
    const open = item.createEl("button", { text: "Open in study Bible", cls: "catena-sp-more" });
    open.onclick = (e) => void openReader(plugin, n.bibleId, { loc: n.start }, wantsNewTab(e)).catch(console.error);
  }
}

export function renderXrefs(plugin: CatenaPlugin, sourcePath: string, panel: HTMLElement, data: PageData, key: string): void {
  const wrap = panel.createDiv({ cls: "catena-sp-xrefs" });
  for (const x of data.xrefs[key] ?? []) {
    const name = noteName(x.target.book, x.target.chapter);
    const href = `${name}#^v${x.target.verse}`;
    const a = wrap.createEl("a", { text: x.label, cls: "internal-link catena-sp-xref", attr: { "data-href": href, href } });
    a.onclick = (e) => {
      // existence guard: never create notes from a click
      e.preventDefault();
      e.stopPropagation();
      if (!plugin.app.metadataCache.getFirstLinkpathDest(name, sourcePath)) {
        new Notice(`Catena: no study page "${name}" yet.`);
        return;
      }
      void plugin.app.workspace.openLinkText(href, sourcePath, false);
    };
  }
}


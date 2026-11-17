/**
 * Study-page sections: a collapsed row under each verse of a `type: study-page` note, rendered live
 * in Reading view from the indexes. Pure DOM on the rendered preview; never reads or writes the file.
 */
import { MarkdownPostProcessorContext, MarkdownRenderChild, Notice } from "obsidian";
import type CatenaPlugin from "../main";
import { noteName } from "../core/canon";
import { isGuessed, type BookCites } from "../core/refsindex";
import { buildChapterCites, compareLines, isFirstContentSection, verseOfSectionInfo, verseRowCounts, type ChapterCite } from "../core/studyRows";
import type { StudyNote, Target } from "../core/types";
import { verseKey } from "../core/verses";
import { openReader } from "./ReaderView";

const CITES_PAGE = 20;
const ALL_EVENT = "catena-sp-all";
const VERSE_ID = /\^v(\d+)\s*$/;

type NoteItem = StudyNote & { bibleId: string; source: string };
type XrefItem = { target: Target; label: string };

type PageData = {
  cites: Map<string, ChapterCite[]>;
  notes: Record<string, NoteItem[]>;
  xrefs: Record<string, XrefItem[]>;
  titles: Map<string, string>;
};

const pageCache = new Map<string, { version: number; data: Promise<PageData> }>();

/** Per-chapter maps, built once per (store version, chapter) and shared by every verse row. */
function pageData(plugin: CatenaPlugin, book: string, chapter: number): Promise<PageData> {
  const store = plugin.store;
  const key = `${book} ${chapter}`;
  const hit = pageCache.get(key);
  if (hit && hit.version === store.version) return hit.data;
  const data = (async (): Promise<PageData> => {
    const infos = await store.books();
    const titles = new Map(infos.map((b) => [b.bookId, b.title]));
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
    return { cites: buildChapterCites(books, book, chapter), notes, xrefs, titles };
  })();
  pageCache.set(key, { version: store.version, data });
  data.catch(() => pageCache.delete(key));
  return data;
}

/** Leading bold number of the section's paragraph (only a `strong` that is its first element child). */
function leadingBold(el: HTMLElement): number | null {
  const strong = el.querySelector("p")?.firstElementChild;
  const t = strong?.tagName === "STRONG" ? strong.textContent?.trim() ?? "" : "";
  return /^\d+$/.test(t) ? Number(t) : null;
}

export function registerStudyPage(plugin: CatenaPlugin): void {
  plugin.registerMarkdownPostProcessor(async (el, ctx) => {
    const fm = (ctx.frontmatter ?? plugin.app.metadataCache.getCache(ctx.sourcePath)?.frontmatter) as Record<string, unknown> | undefined;
    if (fm?.type !== "study-page") return;
    const book = typeof fm.book === "string" ? fm.book : null;
    const chapter = Number(fm.chapter);
    if (!book || !Number.isInteger(chapter)) return;

    const info = ctx.getSectionInfo(el);
    if (!info) return; // embeds / hover previews: no rows, no toolbar
    if (isFirstContentSection(info) && !el.querySelector(".catena-sp-toolbar")) addToolbar(el);

    const verse = verseOfSectionInfo(info, leadingBold(el));
    if (verse === null || el.querySelector(".catena-sp-row")) return;
    let data: PageData;
    try {
      data = await pageData(plugin, book, chapter);
    } catch (e) {
      console.error("Catena study page:", e);
      return;
    }
    renderRow(plugin, ctx, el, data, book, chapter, verse);
  });
}

function addToolbar(el: HTMLElement): void {
  const bar = createDiv({ cls: "catena-sp-toolbar" });
  const mk = (text: string, open: boolean) => {
    const b = bar.createEl("button", { text, cls: "catena-sp-all" });
    b.onclick = () => {
      const root = el.closest(".markdown-preview-view, .markdown-rendered") ?? el.parentElement ?? el;
      root.querySelectorAll(".catena-sp-row").forEach((r) => r.dispatchEvent(new CustomEvent(ALL_EVENT, { detail: open })));
    };
  };
  mk("Expand all", true);
  mk("Collapse all", false);
  el.prepend(bar);
}

type SectionId = "highlights" | "cites" | "notes" | "xrefs" | "compare";

function renderRow(
  plugin: CatenaPlugin, ctx: MarkdownPostProcessorContext, el: HTMLElement, data: PageData,
  book: string, chapter: number, verse: number,
): void {
  const key = verseKey(book, chapter, verse);
  const counts = verseRowCounts(key, {
    highlights: (k) => plugin.highlights.forVerse(k),
    cites: data.cites, notes: data.notes, xrefs: data.xrefs,
  });
  const row = el.createDiv({ cls: "catena-sp-row" });
  const chips = row.createDiv({ cls: "catena-sp-chips" });
  const panels = row.createDiv({ cls: "catena-sp-panels" });
  const defs: { id: SectionId; label: string; n: number | null }[] = [
    { id: "highlights", label: "Highlights", n: null },
    { id: "cites", label: "Cited in", n: counts.cites },
    { id: "notes", label: "Study notes", n: counts.notes },
    { id: "xrefs", label: "Cross-references", n: counts.xrefs },
    { id: "compare", label: "Compare", n: null },
  ];
  const sections: { setOpen: (open: boolean) => void; empty: boolean }[] = [];
  defs.forEach((d, i) => {
    if (i) chips.createSpan({ text: " · ", cls: "catena-sp-sep" });
    const chip = chips.createEl("button", { text: d.n === null && d.id !== "highlights" ? d.label : `${d.label} ${d.n ?? counts.highlights}`, cls: "catena-sp-chip" });
    const empty = d.n === 0;
    if (empty) chip.addClass("is-empty");
    const panel = panels.createDiv({ cls: "catena-sp-panel" });
    panel.hide();
    let rendered = false;
    const setOpen = (open: boolean) => {
      if (open && empty) return;
      chip.toggleClass("is-open", open);
      if (!open) { panel.hide(); return; }
      panel.show();
      if (!rendered) {
        rendered = true;
        void renderSection(plugin, ctx, d.id, panel, data, key).catch((e) => {
          console.error("Catena study page:", e);
          panel.setText("Could not load this section.");
        });
      }
    };
    chip.onclick = () => setOpen(panel.style.display === "none");
    sections.push({ setOpen, empty });
    if (d.id === "highlights") {
      // the index fills in after layout-ready and changes as notes are created: keep count and panel live
      const child = new MarkdownRenderChild(row);
      child.onload = () => {
        child.register(plugin.highlights.onChange(() => {
          chip.setText(`Highlights ${plugin.highlights.forVerse(key).length}`);
          if (rendered) {
            panel.empty();
            void renderHighlights(plugin, panel, key);
          }
        }));
      };
      ctx.addChild(child);
    }
  });
  row.addEventListener(ALL_EVENT, (e) => sections.forEach((s) => s.setOpen((e as CustomEvent<boolean>).detail)));
}

async function renderSection(
  plugin: CatenaPlugin, ctx: MarkdownPostProcessorContext, id: SectionId, panel: HTMLElement, data: PageData, key: string,
): Promise<void> {
  switch (id) {
    case "highlights": return renderHighlights(plugin, panel, key);
    case "cites": return renderCites(plugin, panel, data, key);
    case "notes": return renderNotes(plugin, panel, data, key);
    case "xrefs": return renderXrefs(plugin, ctx, panel, data, key);
    case "compare": return renderCompare(plugin, panel, key);
  }
}

async function renderHighlights(plugin: CatenaPlugin, panel: HTMLElement, key: string): Promise<void> {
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

function renderCites(plugin: CatenaPlugin, panel: HTMLElement, data: PageData, key: string): void {
  const groups = new Map<string, ChapterCite[]>();
  for (const c of data.cites.get(key) ?? []) {
    const l = groups.get(c.bookId);
    if (l) l.push(c); else groups.set(c.bookId, [c]);
  }
  for (const [bookId, items] of groups) {
    const g = panel.createDiv({ cls: "catena-sp-group" });
    g.createDiv({ cls: "catena-sp-group-title", text: data.titles.get(bookId) ?? bookId });
    const list = g.createDiv();
    const draw = (from: number, to: number) => {
      for (const { ref } of items.slice(from, to)) {
        const item = list.createDiv({ cls: "catena-sp-item catena-sp-cite" });
        if (isGuessed(ref)) item.addClass("is-guessed");
        const link = item.createEl("a", { text: ref.label, cls: "catena-sp-cite-label", attr: { href: "#" } });
        link.onclick = (e) => {
          e.preventDefault();
          void openReader(plugin, bookId, { loc: ref.start }).catch(console.error);
        };
        if (isGuessed(ref)) item.createSpan({ text: " ?", cls: "catena-sp-guess", attr: { title: "Guessed reference (no explicit book name)" } });
        if (ref.snippet) item.createDiv({ cls: "catena-sp-snippet", text: ref.snippet });
      }
    };
    draw(0, CITES_PAGE);
    if (items.length > CITES_PAGE) {
      let shown = CITES_PAGE;
      const more = g.createEl("button", { text: `Show more (${items.length - shown})`, cls: "catena-sp-more" });
      more.onclick = () => {
        draw(shown, items.length);
        more.remove();
      };
    }
  }
}

async function renderNotes(plugin: CatenaPlugin, panel: HTMLElement, data: PageData, key: string): Promise<void> {
  const v = key.match(/^(.+) (\d+):(\d+)$/);
  for (const n of data.notes[key] ?? []) {
    const item = panel.createDiv({ cls: "catena-sp-item" });
    item.createDiv({ cls: "catena-sp-meta", text: n.source });
    const e = v ? await plugin.store.verse(n.bibleId, v[1], Number(v[2]), Number(v[3])).catch(() => null) : null;
    if (e) item.createDiv({ cls: "catena-sp-verse", text: e.text.trim() });
    if (n.label) item.createDiv({ cls: "catena-sp-note-label", text: n.label });
    item.createDiv({ cls: "catena-sp-snippet", text: n.preview });
    const open = item.createEl("button", { text: "Open in study Bible", cls: "catena-sp-more" });
    open.onclick = () => void openReader(plugin, n.bibleId, { loc: n.start }).catch(console.error);
  }
}

function renderXrefs(plugin: CatenaPlugin, ctx: MarkdownPostProcessorContext, panel: HTMLElement, data: PageData, key: string): void {
  const wrap = panel.createDiv({ cls: "catena-sp-xrefs" });
  for (const x of data.xrefs[key] ?? []) {
    const name = noteName(x.target.book, x.target.chapter);
    const href = `${name}#^v${x.target.verse}`;
    const a = wrap.createEl("a", { text: x.label, cls: "internal-link catena-sp-xref", attr: { "data-href": href, href } });
    a.onclick = (e) => {
      // existence guard: never create notes from a click
      e.preventDefault();
      e.stopPropagation();
      if (!plugin.app.metadataCache.getFirstLinkpathDest(name, ctx.sourcePath)) {
        new Notice(`Catena: no study page "${name}" yet.`);
        return;
      }
      void plugin.app.workspace.openLinkText(href, ctx.sourcePath, false);
    };
  }
}

async function renderCompare(plugin: CatenaPlugin, panel: HTMLElement, key: string): Promise<void> {
  const translations = await plugin.store.translations();
  const maps: Record<string, Awaited<ReturnType<typeof plugin.store.versemap>> | undefined> = {};
  await Promise.all(translations.map(async (t) => { maps[t.id] = await plugin.store.versemap(t.id).catch(() => undefined); }));
  for (const l of compareLines(key, maps, translations)) {
    const line = panel.createDiv({ cls: "catena-sp-item" });
    if (l.text === null) { line.createSpan({ text: `not in ${l.label}`, cls: "catena-sp-absent" }); continue; }
    line.createSpan({ text: `${l.label}: `, cls: "catena-sp-compare-label" });
    line.createSpan({ text: l.text });
  }
}

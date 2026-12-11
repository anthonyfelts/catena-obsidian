/**
 * Study-page sections: a collapsed row under each verse of a `type: study-page` note, rendered live
 * in Reading view from the indexes. Pure DOM on the rendered preview; never reads or writes the file.
 */
import { renderGreekLine } from "./greekLine";
import { MarkdownRenderChild } from "obsidian";
import type CatenaPlugin from "../main";
import { compareLines, isFirstContentSection, verseOfSectionInfo, verseRowCounts } from "../core/studyRows";
import { verseKey } from "../core/verses";
import { pageData, renderCites, renderHighlights, renderNotes, renderXrefs, type PageData } from "./verseSections";

export const ALL_EVENT = "catena-sp-all";
const VERSE_ID = /\^v(\d+)\s*$/;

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
    // subscribe only once Obsidian loads the child: if the section re-rendered while `pageData` was
    // pending, the child never loads or unloads, and an eager subscription would leak
    const row = buildVerseRow(plugin, el, { sourcePath: ctx.sourcePath, book, chapter, verse, data, lazy: true });
    const child = new MarkdownRenderChild(row.el);
    child.onload = row.start;
    child.onunload = row.dispose;
    ctx.addChild(child);
    // Reading view has no cursor: a click on the verse sets the verse panel's verse
    el.addEventListener("click", () => plugin.versePanel?.setVerse(verseKey(book, chapter, verse)));
  });
}

/** The Expand all / Collapse all bar. Callers decide which rows `onAll` reaches. */
export function buildToolbar(onAll: (open: boolean) => void): HTMLElement {
  const bar = document.createElement("div");
  bar.className = "catena-sp-toolbar";
  const mk = (text: string, open: boolean) => {
    const b = bar.createEl("button", { text, cls: "catena-sp-all" });
    b.onclick = () => onAll(open);
  };
  mk("Expand all", true);
  mk("Collapse all", false);
  return bar;
}

function addToolbar(el: HTMLElement): void {
  el.prepend(buildToolbar((open) => {
    const root = el.closest(".markdown-preview-view, .markdown-rendered") ?? el.parentElement ?? el;
    root.querySelectorAll(".catena-sp-row").forEach((r) => r.dispatchEvent(new CustomEvent(ALL_EVENT, { detail: open })));
  }));
}

export type SectionId = "highlights" | "cites" | "notes" | "xrefs" | "compare";

export interface VerseRowOptions {
  sourcePath: string;
  book: string;
  chapter: number;
  verse: number;
  data: PageData;
  /** Sections that start expanded. */
  open?: ReadonlySet<SectionId>;
  /** Fired on every user or `setAll` open/close of a non-empty section. */
  onToggle?: (id: SectionId, open: boolean) => void;
  /** Defer the highlight-index subscription until `start()` is called. */
  lazy?: boolean;
}

/**
 * Builds the collapsed section row under `parent`; needs no post-processor context.
 * The row subscribes to the highlight index (at build, or on `start()` when `lazy`): callers MUST call
 * `dispose()` exactly when the row goes away.
 */
export function buildVerseRow(
  plugin: CatenaPlugin, parent: HTMLElement, opts: VerseRowOptions,
): { el: HTMLElement; setAll(open: boolean): void; start(): void; dispose(): void } {
  const { data, sourcePath } = opts;
  const key = verseKey(opts.book, opts.chapter, opts.verse);
  const counts = verseRowCounts(key, {
    highlights: (k) => plugin.highlights.forVerse(k),
    cites: data.cites, dict: data.dict, notes: data.notes, xrefs: data.xrefs,
  });
  const row = parent.createDiv({ cls: "catena-sp-row" });
  const chips = row.createDiv({ cls: "catena-sp-chips" });
  const panels = row.createDiv({ cls: "catena-sp-panels" });
  const defs: { id: SectionId; label: string; n: number | null }[] = [
    { id: "highlights", label: "Highlights", n: null },
    { id: "cites", label: "Cited in", n: counts.cites },
    { id: "notes", label: "Study notes", n: counts.notes },
    { id: "xrefs", label: "Cross-references", n: counts.xrefs },
    { id: "compare", label: "Compare", n: null },
  ];
  const setters: ((open: boolean) => void)[] = [];
  let off: (() => void) | null = null;
  let onHighlights: (() => void) | null = null;
  let disposed = false;
  const start = () => {
    if (disposed || off || !onHighlights) return;
    off = plugin.highlights.onChange(onHighlights);
  };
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
        void renderSection(plugin, sourcePath, d.id, panel, data, key).catch((e) => {
          console.error("Catena study page:", e);
          panel.setText("Could not load this section.");
        });
      }
    };
    const toggle = (open: boolean) => {
      if (empty) return;
      setOpen(open);
      opts.onToggle?.(d.id, open);
    };
    chip.onclick = () => toggle(panel.style.display === "none");
    setters.push(toggle);
    if (opts.open?.has(d.id)) setOpen(true);
    if (d.id === "highlights") {
      // the index fills in after layout-ready and changes as notes are created: keep count and panel live
      onHighlights = () => {
        chip.setText(`Highlights ${plugin.highlights.forVerse(key).length}`);
        if (rendered) {
          panel.empty();
          void renderHighlights(plugin, panel, key);
        }
      };
    }
  });
  const setAll = (open: boolean) => setters.forEach((t) => t(open));
  row.addEventListener(ALL_EVENT, (e) => setAll((e as CustomEvent<boolean>).detail));
  if (!opts.lazy) start();
  return { el: row, setAll, start, dispose: () => { disposed = true; off?.(); off = null; } };
}

async function renderSection(
  plugin: CatenaPlugin, sourcePath: string, id: SectionId, panel: HTMLElement, data: PageData, key: string,
): Promise<void> {
  switch (id) {
    case "highlights": return renderHighlights(plugin, panel, key);
    case "cites": return renderCites(plugin, panel, data, key);
    case "notes": return renderNotes(plugin, panel, data, key);
    case "xrefs": return renderXrefs(plugin, sourcePath, panel, data, key);
    case "compare": return renderCompare(plugin, panel, key);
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
  const greek = panel.createDiv({ cls: "catena-sp-item" });
  if (!(await renderGreekLine(plugin, greek, key))) greek.remove();
}

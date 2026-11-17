/**
 * Study-page sections: a collapsed row under each verse of a `type: study-page` note, rendered live
 * in Reading view from the indexes. Pure DOM on the rendered preview; never reads or writes the file.
 */
import { MarkdownPostProcessorContext, MarkdownRenderChild } from "obsidian";
import type CatenaPlugin from "../main";
import { compareLines, isFirstContentSection, verseOfSectionInfo, verseRowCounts } from "../core/studyRows";
import { verseKey } from "../core/verses";
import { pageData, renderCites, renderHighlights, renderNotes, renderXrefs, type PageData } from "./verseSections";

const ALL_EVENT = "catena-sp-all";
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
    renderRow(plugin, ctx, el, data, book, chapter, verse);
    // Reading view has no cursor: a click on the verse sets the verse panel's verse
    el.addEventListener("click", () => plugin.versePanel?.setVerse(verseKey(book, chapter, verse)));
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
    case "xrefs": return renderXrefs(plugin, ctx.sourcePath, panel, data, key);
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
}

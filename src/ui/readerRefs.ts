/** Scripture reference links inside book sections: decoration, click, hover, and corrections. */
import { App, Menu, Modal, Notice } from "obsidian";
import type CatenaPlugin from "../main";
import { noteName, parseTyped } from "../core/canon";
import { effectiveRefs, isGuessed, matchOverrides, targetLabel } from "../core/refsindex";
import type { Override, Ref, Target } from "../core/types";
import { verseKey } from "../core/verses";
import { openVerse } from "./bibleNav";
import type { ReaderView } from "./ReaderView";
import { decorateRefs, unwrapRefs } from "./wrapRefs";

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
export async function openRefTarget(plugin: CatenaPlugin, ref: Ref): Promise<void> {
  const t = ref.target;
  if (plugin.settings.verseLinkTarget === "reader") {
    await openVerse(plugin, verseKey(t.book, t.chapter, t.verse));
    return;
  }
  const name = noteName(t.book, t.chapter);
  if (!plugin.app.metadataCache.getFirstLinkpathDest(name, "")) {
    new Notice(`Catena: no study page "${name}" yet.`);
    return;
  }
  await plugin.app.workspace.openLinkText(`${name}#^v${t.verse}`, "", false);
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

function framePos(el: Element, x: number, y: number): { x: number; y: number } {
  const fr = (el.ownerDocument.defaultView?.frameElement as HTMLElement | null)?.getBoundingClientRect();
  return { x: (fr?.left ?? 0) + x, y: (fr?.top ?? 0) + y };
}

/** Attach reference links to every section of a (non-Bible) reader; returns a disposer. */
export function attachReaderRefs(plugin: CatenaPlugin, reader: ReaderView): () => void {
  const bookId = reader.bookId;
  const overridesPath = `_system/books/${bookId}/overrides.json`;
  const wired = new WeakSet<Document>();
  const tokens = new WeakMap<Document, number>();
  let disposed = false;
  let popover: HTMLElement | null = null;
  let hoverTimer: number | undefined;

  type Data = { all: Ref[]; overrides: Override[]; eff: Ref[]; byId: Map<string, Ref>; matched: Map<string, Override> };
  const load = async (): Promise<Data | null> => {
    const [rf, ov] = await Promise.all([plugin.store.refs(bookId), plugin.store.overrides(bookId)]);
    const all = rf.refs;
    const eff = effectiveRefs(all, ov.overrides);
    return { all, overrides: ov.overrides, eff, byId: new Map(eff.map((r) => [r.id, r])), matched: matchOverrides(all, ov.overrides) };
  };

  const closePopover = () => {
    window.clearTimeout(hoverTimer);
    popover?.remove();
    popover = null;
  };

  const decorate = async (index: number, doc: Document): Promise<void> => {
    const token = (tokens.get(doc) ?? 0) + 1;
    tokens.set(doc, token);
    wire(index, doc);
    const data = await load().catch((e) => {
      console.warn("Catena refs: not available for", bookId, e);
      return null;
    });
    if (!data || disposed || tokens.get(doc) !== token) return;
    unwrapRefs(doc);
    const specs = data.eff.filter((r) => r.start.spine === index).map((r) => ({ id: r.id, start: r.start, end: r.end, guessed: isGuessed(r) }));
    decorateRefs(doc, specs);
  };

  const redecorateAll = async (): Promise<void> => {
    for (const { index, doc } of reader.view?.renderer?.getContents?.() ?? []) await decorate(index, doc);
  };

  const saveOverrides = async (next: Override[]): Promise<void> => {
    await plugin.writer.writeJson(overridesPath, { overrides: next });
    plugin.store.invalidate(overridesPath);
    await redecorateAll();
  };

  const correct = async (ref: Ref, make: (cur: Override | undefined) => Override | null): Promise<void> => {
    const data = await load();
    if (!data) return;
    const orig = data.all.find((r) => r.id === ref.id) ?? ref;
    const cur = data.matched.get(ref.id);
    const made = make(cur);
    const next = data.overrides.filter((o) => o !== cur);
    if (made) next.push({ ...made, ref_id: orig.id, label: orig.label });
    await saveOverrides(next);
  };

  const showPopover = async (span: HTMLElement, ref: Ref): Promise<void> => {
    const v = await verseText(plugin, ref.target).catch(() => null);
    if (disposed || !span.isConnected) return;
    closePopover();
    const pop = reader.contentEl.createDiv({ cls: "popover hover-popover catena-ref-popover" });
    const head = `${ref.label} → ${targetLabel(ref.target)}${isGuessed(ref) ? " (guessed)" : ""}`;
    pop.createDiv({ cls: "catena-ref-popover-head", text: head });
    pop.createDiv({ cls: "catena-ref-popover-text", text: v ? v.text : "Verse text not available." });
    if (v) pop.createDiv({ cls: "catena-ref-popover-tr", text: v.label });
    popover = pop;
    const lr = span.getBoundingClientRect();
    const fr = (span.ownerDocument.defaultView?.frameElement as HTMLElement | null)?.getBoundingClientRect();
    const cr = reader.contentEl.getBoundingClientRect();
    const width = Math.min(380, cr.width - 16);
    const x = (fr?.left ?? 0) + lr.left - cr.left;
    const y = (fr?.top ?? 0) + lr.bottom - cr.top + 4;
    pop.style.width = `${width}px`;
    pop.style.left = `${Math.max(8, Math.min(x, cr.width - width - 8))}px`;
    pop.style.top = `${Math.max(8, Math.min(y, cr.height - 100))}px`;
  };

  const refOf = async (span: HTMLElement | null): Promise<Ref | null> => {
    const id = span?.getAttribute("data-ref");
    if (!id) return null;
    const data = await load().catch(() => null);
    return data?.byId.get(id) ?? null;
  };

  const menuFor = async (span: HTMLElement, ref: Ref, e: MouseEvent): Promise<void> => {
    const data = await load().catch(() => null);
    const hasOverride = !!data?.matched.get(ref.id);
    const menu = new Menu();
    menu.addItem((i) => i.setTitle("Change verse…").setIcon("pencil").onClick(() => {
      new ChangeVerseModal(plugin.app, targetLabel(ref.target), (t) =>
        correct(ref, () => ({ ref_id: ref.id, label: ref.label, action: "retarget", target: t }))).open();
    }));
    menu.addItem((i) => i.setTitle("Not a Bible reference").setIcon("x").onClick(() => {
      void correct(ref, () => ({ ref_id: ref.id, label: ref.label, action: "remove", target: null })).catch(console.error);
    }));
    if (hasOverride) {
      menu.addItem((i) => i.setTitle("Undo correction").setIcon("undo").onClick(() => {
        void correct(ref, () => null).catch(console.error);
      }));
    }
    menu.showAtPosition(framePos(span, e.clientX, e.clientY));
  };

  function wire(_index: number, doc: Document): void {
    if (wired.has(doc)) return;
    wired.add(doc);
    const spanOf = (e: Event) => (e.target as Element | null)?.closest?.("span.catena-ref") as HTMLElement | null;
    doc.addEventListener("click", (e) => {
      const span = spanOf(e);
      if (!span || e.button !== 0) return;
      const sel = doc.getSelection();
      if (sel && !sel.isCollapsed) return;
      e.preventDefault();
      e.stopPropagation();
      closePopover();
      void refOf(span).then((r) => r && openRefTarget(plugin, r)).catch(console.error);
    }, true);
    doc.addEventListener("contextmenu", (e) => {
      const span = spanOf(e);
      if (!span) return;
      e.preventDefault();
      closePopover();
      void refOf(span).then((r) => r && menuFor(span, r, e)).catch(console.error);
    }, true);
    doc.addEventListener("mouseover", (e) => {
      const span = spanOf(e);
      if (!span) return;
      window.clearTimeout(hoverTimer);
      hoverTimer = window.setTimeout(() => {
        void refOf(span).then((r) => r && showPopover(span, r)).catch(console.error);
      }, HOVER_DELAY_MS);
    });
    doc.addEventListener("mouseout", (e) => {
      const span = spanOf(e);
      if (!span) return;
      const to = (e as MouseEvent).relatedTarget as Element | null;
      if (to?.closest?.("span.catena-ref")?.getAttribute("data-ref") === span.getAttribute("data-ref")) return;
      closePopover();
    });
    doc.addEventListener("pointerdown", closePopover);
  }

  const off = reader.onSectionLoad((index, doc) => void decorate(index, doc).catch(console.error));
  return () => {
    disposed = true;
    off();
    closePopover();
  };
}

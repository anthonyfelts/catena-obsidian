/** The verse panel's Commentary section: what each commentary says on the current verse. */
import type CatenaPlugin from "../main";
import { emphasisClasses, renderPart, sectionsForVerse, type CommentarySection, type Emphasis } from "../core/commentary";
import type { BookTexts, TextBook } from "../core/bookText";
import { effectiveRefs } from "../core/refsindex";
import type { Ref } from "../core/types";
import { verseKey } from "../core/verses";
import { footnoteAt, openFootnotePopup } from "./footnotePopup";
import { openReader } from "./ReaderView";
import { renderGroup } from "./verseSections";
import { wantsNewTab } from "./newTab";

/** Sections with more text than this start shortened. */
const LONG = 1200;

export type CommentaryContext = {
  texts: BookTexts;
  /** The panel element footnote popups are placed in. */
  host: HTMLElement;
  /** False once the panel shows something else: late text is then dropped. */
  isCurrent: () => boolean;
  onVerse: (key: string) => void;
  /** Sections the owner expanded with Show all, kept while the panel stays on the verse. */
  expanded: Set<string>;
};

const emphasisCache = new WeakMap<TextBook, Map<string, Promise<Emphasis>>>();

/** Italic and bold classes from the stylesheets `doc` links to. */
function emphasisOf(book: TextBook, index: number, doc: Document): Promise<Emphasis> {
  const hrefs = Array.from(doc.querySelectorAll("link[href]"))
    .filter((l) => /stylesheet/i.test(l.getAttribute("rel") ?? ""))
    .map((l) => book.sections[index].resolveHref?.(l.getAttribute("href") ?? "") ?? "").filter(Boolean);
  const key = hrefs.join("\n");
  let byFiles = emphasisCache.get(book);
  if (!byFiles) emphasisCache.set(book, (byFiles = new Map()));
  let e = byFiles.get(key);
  if (!e) {
    const load = async (h: string) => { try { return (await book.loadText?.(h)) ?? ""; } catch { return ""; } };
    e = Promise.all(hrefs.map(load)).then((css) => emphasisClasses(css.join("\n")));
    byFiles.set(key, e);
  }
  return e;
}

/** Adds one folding group per commentary with a section on `key`; returns how many sections there are. */
export async function renderCommentary(plugin: CatenaPlugin, panel: HTMLElement, key: string, ctx: CommentaryContext): Promise<number> {
  let count = 0;
  for (const b of await plugin.store.books()) {
    if (b.kind !== "book") continue;
    const sections = sectionsForVerse(await plugin.store.sections(b.bookId).catch(() => null), key);
    if (!sections.length) continue;
    count += sections.length;
    renderGroup(plugin, panel, `commentary:${b.bookId}`, b.name ?? b.title, sections,
      (list, s) => renderItem(plugin, list, b.bookId, s, ctx));
  }
  return count;
}

function renderItem(plugin: CatenaPlugin, list: HTMLElement, bookId: string, s: CommentarySection, ctx: CommentaryContext): void {
  const item = list.createDiv({ cls: "catena-sp-item catena-cm-item" });
  item.createDiv({ cls: "catena-cm-label", text: s.label });
  const text = item.createDiv({ cls: "catena-cm-text", text: "Loading…" });
  const foot = item.createDiv({ cls: "catena-cm-foot" });
  const open = foot.createEl("a", { text: "Open in book", cls: "catena-cm-open", attr: { href: "#" } });
  open.onclick = (e) => {
    e.preventDefault();
    void openReader(plugin, bookId, { loc: s.start }, wantsNewTab(e)).catch(console.error);
  };
  void (async () => {
    try {
      const body = await sectionText(plugin, bookId, s, ctx);
      if (!ctx.isCurrent()) return;
      text.textContent = "";
      text.append(...Array.from(body.childNodes));
      if ((text.textContent ?? "").length > LONG) shorten(text, foot, open, `${bookId} ${s.label}`, ctx.expanded);
    } catch (e) {
      console.error("Catena commentary:", e);
      if (ctx.isCurrent()) text.textContent = "Could not read this book's text.";
    }
  })();
}

function shorten(text: HTMLElement, foot: HTMLElement, before: HTMLElement, id: string, expanded: Set<string>): void {
  const more = foot.createEl("button", { cls: "catena-sp-more catena-cm-more" });
  foot.insertBefore(more, before);
  const show = () => {
    const all = expanded.has(id);
    text.classList.toggle("is-short", !all);
    more.textContent = all ? "Show less" : "Show all";
    more.setAttribute("aria-expanded", String(all));
  };
  more.onclick = () => {
    if (!expanded.delete(id)) expanded.add(id);
    show();
  };
  show();
}

async function sectionText(plugin: CatenaPlugin, bookId: string, s: CommentarySection, ctx: CommentaryContext): Promise<HTMLElement> {
  const [book, refs] = await Promise.all([ctx.texts.book(bookId), bookRefs(plugin, bookId)]);
  const out = document.createElement("div");
  for (const part of s.parts) {
    const index = part.start.spine;
    const doc = await ctx.texts.doc(bookId, index);
    const ok = renderPart(out, doc, part, {
      emphasis: await emphasisOf(book, index, doc),
      refs,
      onRef: ({ target: t }) => ctx.onVerse(verseKey(t.book, t.chapter, t.verse)),
      onNote: (href, link) => void showNote(plugin, bookId, index, href, link, ctx).catch(console.error),
    });
    if (!ok) throw new Error(`${bookId} ${s.label}: text not found at ${part.start.path}`);
  }
  return out;
}

/** References with the owner's corrections; a book without an index just has no links. */
async function bookRefs(plugin: CatenaPlugin, bookId: string): Promise<Ref[]> {
  try {
    const [refs, ov] = await Promise.all([plugin.store.refs(bookId), plugin.store.overrides(bookId)]);
    return effectiveRefs(refs.refs, ov.overrides);
  } catch {
    return [];
  }
}

async function showNote(plugin: CatenaPlugin, bookId: string, index: number, href: string, link: HTMLElement, ctx: CommentaryContext): Promise<void> {
  const book = await ctx.texts.book(bookId);
  const full = book.sections[index].resolveHref?.(href) ?? href;
  const goTo = () => void openReader(plugin, bookId, { href: full }).catch(console.error);
  const paras = await footnoteAt(book, full, (i) => ctx.texts.doc(bookId, i));
  if (!ctx.isCurrent()) return;
  ctx.host.querySelector(".catena-footnote")?.remove();
  if (!paras.length) return goTo();
  const pop = openFootnotePopup(ctx.host, link.getBoundingClientRect(), paras, () => { pop.remove(); goTo(); });
}

/** Footnote popup shared by the reader and the verse panel's commentary. */
import type { TextBook } from "../core/bookText";
import { footnoteBlock, footnoteParagraphs } from "../core/footnotes";

/** Text of the note `href` points to; [] when it is not a note (or not in this book). */
export async function footnoteAt(
  book: Pick<TextBook, "resolveHref">, href: string, docAt: (index: number) => Promise<Document | undefined>,
): Promise<string[]> {
  const resolved = book.resolveHref(href);
  if (!resolved || resolved.index < 0) return [];
  const doc = await docAt(resolved.index);
  const target = doc ? resolved.anchor(doc) : null;
  // by node type: the document may come from another window (the reader's iframe)
  const node = target && typeof target === "object" ? target : null;
  const el = !node ? null : "startContainer" in node ? node.startContainer.parentElement : node;
  const block = el ? footnoteBlock(el) : null;
  return block ? footnoteParagraphs(block) : [];
}

/** Popup inside `host`, below `at` (viewport coordinates). The caller removes it. */
export function openFootnotePopup(
  host: HTMLElement, at: { left: number; bottom: number }, paras: string[], onGo: () => void,
): HTMLElement {
  const pop = host.createDiv({ cls: "popover hover-popover catena-footnote" });
  const body = pop.createDiv({ cls: "catena-footnote-body" });
  for (const p of paras) body.createEl("p", { text: p });
  const go = pop.createEl("a", { cls: "catena-footnote-go", text: "Go to note", attr: { href: "#" } });
  go.onclick = (ev) => {
    ev.preventDefault();
    onGo();
  };
  const cr = host.getBoundingClientRect();
  const width = Math.min(420, cr.width - 16);
  pop.style.width = `${width}px`;
  pop.style.left = `${Math.max(8, Math.min(at.left - cr.left, cr.width - width - 8))}px`;
  pop.style.top = `${host.scrollTop + Math.max(8, Math.min(at.bottom - cr.top + 4, cr.height - 80))}px`;
  return pop;
}

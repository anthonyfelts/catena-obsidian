/** Footnote reference detection and footnote-body extraction (pure DOM). */

const OPS = "http://www.idpf.org/2007/ops";

function tokens(el: Element, attr: "type" | "role"): Set<string> {
  const v = attr === "type"
    ? el.getAttributeNS(OPS, "type") ?? el.getAttribute("epub:type")
    : el.getAttribute("role");
  return new Set((v ?? "").split(/\s+/).filter(Boolean));
}

const local = (el: Element | null) => el?.localName.toLowerCase() ?? "";

function isSuper(el: Element | null): boolean {
  if (!el) return false;
  if (local(el) === "sup") return true;
  const va = el.ownerDocument.defaultView?.getComputedStyle?.(el)?.verticalAlign ?? "";
  return va === "super" || va === "top" || va === "text-top";
}

/**
 * True for a link to a footnote: epub:type/role noteref (or biblio/gloss refs), or — for
 * converted books without semantics — a fragment link that is superscript or uses Word's
 * `_ftnref`/`#_ftn` naming. Backlinks are excluded.
 */
export function isNoteref(a: Element): boolean {
  const types = tokens(a, "type"), roles = tokens(a, "role");
  if (types.has("backlink") || roles.has("doc-backlink")) return false;
  if (["noteref", "biblioref", "glossref"].some((t) => types.has(t)) ||
      ["doc-noteref", "doc-biblioref", "doc-glossref"].some((r) => roles.has(r))) return true;
  const href = a.getAttribute("href") ?? "";
  const hash = href.indexOf("#");
  if (hash < 0 || hash === href.length - 1) return false;
  if (/^_?ftnref/i.test(a.getAttribute("id") ?? "") || /^_?ftn\d/i.test(href.slice(hash + 1))) return true;
  return isSuper(a) || (a.children.length === 1 && isSuper(a.children[0])) || isSuper(a.parentElement);
}

const INLINE = new Set(["a", "span", "sup", "sub", "em", "strong", "i", "b", "small", "big", "u"]);
const NOTE_TYPES = ["footnote", "endnote", "rearnote", "note"];
const NOTE_ROLES = ["doc-footnote", "doc-endnote", "note"];

function isNoteContainer(el: Element): boolean {
  const types = tokens(el, "type"), roles = tokens(el, "role");
  return NOTE_TYPES.some((t) => types.has(t)) || NOTE_ROLES.some((r) => roles.has(r)) ||
    ["aside", "li"].includes(local(el)) || /^_?ftn\d+$/i.test(el.getAttribute("id") ?? "");
}

/** The element holding the whole footnote that `target` (the link's destination) belongs to. */
export function footnoteBlock(target: Element): Element | null {
  let el: Element = target;
  while (INLINE.has(local(el)) && el.parentElement && local(el.parentElement) !== "body") el = el.parentElement;
  if (local(el) === "body") return null;
  if (isNoteContainer(el)) return el;
  const parent = el.parentElement;
  if (parent && local(parent) !== "body" && isNoteContainer(parent)) return parent;
  return el;
}

/** Plain-text paragraphs of a footnote block (whitespace collapsed). */
export function footnoteParagraphs(el: Element): string[] {
  const clean = (s: string | null) => (s ?? "").replace(/[\s﻿]+/g, " ").trim();
  const blocks = Array.from(el.querySelectorAll("p, li, div, blockquote"))
    .filter((b) => !b.querySelector("p, li, div, blockquote"));
  const out = (blocks.length ? blocks : [el]).map((b) => clean(b.textContent)).filter(Boolean);
  return out;
}

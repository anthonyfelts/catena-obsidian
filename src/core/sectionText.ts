/**
 * The text model shared by highlight creation and re-anchoring (pure DOM).
 *
 * A section's searchable text is the concatenation, in document order, of every non-empty text
 * node below <body>, skipping text inside excluded elements (for Bibles: footnote/noteref anchors,
 * so the text matches the verse map's). Positions in it are code points. `quote`/`prefix`/`suffix`
 * are cut from this text at the selection's boundaries and then whitespace-collapsed (so a quote
 * spanning paragraphs reads as one line in the note); `findQuote` searches the same text, exact
 * first and whitespace-collapsed as a fallback, so a stored selector always finds its origin.
 */
import { findQuote, quoteSelector, type QuoteSelector } from "./anchor";
import { locationAt, utf16ToCp, cpToUtf16 } from "./location";
import { textBoundary } from "./rangeLocations";
import type { Location } from "./types";

const OPS = "http://www.idpf.org/2007/ops";
const SHOW_TEXT = 4;

/** Bible footnote markers: `a[epub|type=noteref]`, `a.fnref`, `a.enref`, `sup > a[href^='#f']`. */
export function isBibleNoteAnchor(el: Element): boolean {
  if (el.localName.toLowerCase() !== "a") return false;
  const type = el.getAttributeNS(OPS, "type") ?? el.getAttribute("epub:type") ?? "";
  if (type.split(/\s+/).includes("noteref")) return true;
  const cls = (el.getAttribute("class") ?? "").split(/\s+/);
  if (cls.includes("fnref") || cls.includes("enref")) return true;
  return el.parentElement?.localName.toLowerCase() === "sup" && (el.getAttribute("href") ?? "").startsWith("#f");
}

export type Seg = { node: Text; start: number; len: number };
export type SectionText = { text: string; segs: Seg[]; index: Map<Text, number> };

function excluded(node: Node, body: Element, exclude?: (el: Element) => boolean): boolean {
  if (!exclude) return false;
  for (let el = node.parentElement; el && el !== body; el = el.parentElement) if (exclude(el)) return true;
  return false;
}

export function buildSectionText(body: Element, exclude?: (el: Element) => boolean): SectionText {
  const doc = body.ownerDocument;
  const w = doc.createTreeWalker(body, SHOW_TEXT);
  const segs: Seg[] = [];
  const index = new Map<Text, number>();
  const parts: string[] = [];
  let cp = 0;
  for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) {
    if (!n.data.length || excluded(n, body, exclude)) continue;
    const len = utf16ToCp(n.data, n.data.length);
    index.set(n, segs.length);
    segs.push({ node: n, start: cp, len });
    parts.push(n.data);
    cp += len;
  }
  return { text: parts.join(""), segs, index };
}

const total = (st: SectionText) => (st.segs.length ? st.segs[st.segs.length - 1].start + st.segs[st.segs.length - 1].len : 0);

/** Code point position of a DOM boundary point; points in excluded text snap to the next included text. */
export function cpOfPoint(st: SectionText, node: Node, offset: number, side: "start" | "end"): number {
  const b = textBoundary(node, offset, side);
  if (!b) return side === "start" ? 0 : total(st);
  const i = st.index.get(b.node);
  if (i !== undefined) return st.segs[i].start + utf16ToCp(b.node.data, b.offset);
  for (const s of st.segs) {
    if (b.node.compareDocumentPosition(s.node) & Node.DOCUMENT_POSITION_FOLLOWING) return s.start;
  }
  return total(st);
}

export function rangeCps(st: SectionText, range: Range): { startCp: number; endCp: number } {
  const startCp = cpOfPoint(st, range.startContainer, range.startOffset, "start");
  const endCp = cpOfPoint(st, range.endContainer, range.endOffset, "end");
  return { startCp, endCp: Math.max(startCp, endCp) };
}

export const collapseWs = (s: string): string => s.replace(/\s+/g, " ");

/** Quote, prefix and suffix of a range (whitespace-collapsed), plus its code point span. */
export function selectorForRange(st: SectionText, range: Range): QuoteSelector & { startCp: number; endCp: number } {
  const { startCp, endCp } = rangeCps(st, range);
  const s = quoteSelector(st.text, startCp, endCp);
  return { quote: collapseWs(s.quote), prefix: collapseWs(s.prefix), suffix: collapseWs(s.suffix), startCp, endCp };
}

/** The (whitespace-collapsed) text a stored range covers today. */
export function rangeQuote(st: SectionText, range: Range): string {
  const { startCp, endCp } = rangeCps(st, range);
  return collapseWs(Array.from(st.text).slice(startCp, endCp).join(""));
}

export function sameQuote(a: string, b: string): boolean {
  return collapseWs(a).trim() === collapseWs(b).trim();
}

/** DOM point at code point `cp`; a start point sits at the beginning of a node, an end point at the end of one. */
export function pointOfCp(st: SectionText, cp: number, side: "start" | "end"): { node: Text; utf16Offset: number } | null {
  for (const s of st.segs) {
    const inside = side === "start" ? cp >= s.start && cp < s.start + s.len : cp > s.start && cp <= s.start + s.len;
    if (inside) return { node: s.node, utf16Offset: cpToUtf16(s.node.data, cp - s.start) };
  }
  if (!st.segs.length) return null;
  if (side === "start" && cp === total(st)) { const s = st.segs[st.segs.length - 1]; return { node: s.node, utf16Offset: s.node.data.length }; }
  if (side === "end" && cp === 0) return { node: st.segs[0].node, utf16Offset: 0 };
  return null;
}

/** Find a stored selector in a section and return its Locations (null when absent or ambiguous). */
export function locateQuote(
  st: SectionText, sel: QuoteSelector, body: Element, spine: number, href: string,
): { start: Location; end: Location } | null {
  const hit = findQuote(st.text, sel);
  if (!hit) return null;
  const a = pointOfCp(st, hit.startCp, "start");
  const b = pointOfCp(st, hit.endCp, "end");
  if (!a || !b) return null;
  try {
    return { start: locationAt(body, a.node, a.utf16Offset, spine, href), end: locationAt(body, b.node, b.utf16Offset, spine, href) };
  } catch {
    return null;
  }
}

/** DOM Range boundaries -> Plan 1 Locations (pure DOM; no Obsidian). */
import { locationAt } from "./location";
import type { Location } from "./types";

const TEXT_NODE = 3;
const SHOW_TEXT = 4;

const isText = (n: Node | null): n is Text => !!n && n.nodeType === TEXT_NODE && (n as Text).data.length > 0;

function deepestLast(n: Node): Node {
  while (n.lastChild) n = n.lastChild;
  return n;
}

function walker(n: Node): TreeWalker {
  const doc = n.ownerDocument ?? (n as Document);
  return doc.createTreeWalker(doc, SHOW_TEXT);
}

/** First non-empty text node at or after `n` in document order (including n's subtree). */
function firstTextFrom(n: Node): Text | null {
  if (isText(n)) return n;
  const w = walker(n);
  w.currentNode = n;
  for (let t = w.nextNode(); t; t = w.nextNode()) if (isText(t)) return t;
  return null;
}

/** First non-empty text node after the whole subtree of `n`. */
function firstTextAfter(n: Node): Text | null {
  const w = walker(n);
  w.currentNode = deepestLast(n);
  for (let t = w.nextNode(); t; t = w.nextNode()) if (isText(t)) return t;
  return null;
}

/** Last non-empty text node within `n`'s subtree or before it. */
function lastTextUpTo(n: Node): Text | null {
  const d = deepestLast(n);
  if (isText(d)) return d;
  const w = walker(n);
  w.currentNode = d;
  for (let t = w.previousNode(); t; t = w.previousNode()) if (isText(t)) return t;
  return null;
}

/** Last non-empty text node strictly before `n` (not inside it). */
function lastTextBefore(n: Node): Text | null {
  const w = walker(n);
  w.currentNode = n;
  for (let t = w.previousNode(); t; t = w.previousNode()) if (isText(t) && !n.contains(t)) return t;
  return null;
}

/**
 * Normalize a boundary point to a non-empty text node. A `start` boundary on an element moves
 * to the start of the following text; an `end` boundary to the end of the preceding text (each
 * falling back to the other direction when nothing is there).
 */
export function textBoundary(
  node: Node, offset: number, side: "start" | "end" = "start",
): { node: Text; offset: number } | null {
  if (isText(node)) return { node, offset: Math.max(0, Math.min(offset, node.data.length)) };
  const after = node.childNodes[offset] ?? null;
  const before = offset > 0 ? node.childNodes[offset - 1] ?? null : null;
  const next = () => (after ? firstTextFrom(after) : firstTextAfter(node));
  const prev = () => (before ? lastTextUpTo(before) : lastTextBefore(node));
  if (side === "start") {
    const n = next();
    if (n) return { node: n, offset: 0 };
    const p = prev();
    return p ? { node: p, offset: p.data.length } : null;
  }
  const p = prev();
  if (p) return { node: p, offset: p.data.length };
  const n = next();
  return n ? { node: n, offset: 0 } : null;
}

function toLocation(
  body: Element, node: Node, offset: number, side: "start" | "end", spine: number, href: string,
): Location | null {
  const b = textBoundary(node, offset, side);
  if (!b || !body.contains(b.node)) return null;
  try {
    return locationAt(body, b.node, b.offset, spine, href);
  } catch {
    return null;
  }
}

/** Start/end (exclusive) Locations of a range in a section document; null if it holds no text. */
export function locationsOfRange(
  range: Range, body: Element, spine: number, href: string,
): { start: Location; end: Location } | null {
  if (!range.toString()) return null;
  const start = toLocation(body, range.startContainer, range.startOffset, "start", spine, href);
  const end = toLocation(body, range.endContainer, range.endOffset, "end", spine, href);
  return start && end ? { start, end } : null;
}

/** Location of a single boundary point (e.g. the start of the visible range). */
export function locationOfPoint(
  body: Element, node: Node, offset: number, spine: number, href: string,
): Location | null {
  return toLocation(body, node, offset, "start", spine, href);
}

/**
 * Decorating a rendered section with reference spans. DOM-only (no Obsidian imports) so it can
 * be tested under jsdom. Only the rendered document is mutated, never the EPUB.
 */
import { bodyOf, domPoint } from "../core/location";
import type { Location } from "../core/types";

const TEXT_NODE = 3;
const SHOW_TEXT = 4;

export type RefSpec = { id: string; start: Location; end: Location; guessed: boolean };

/** Text nodes (with in-node bounds) that `range` covers. */
function segments(range: Range): { node: Text; s: number; e: number }[] {
  const { startContainer: sc, startOffset: so, endContainer: ec, endOffset: eo } = range;
  if (sc === ec && sc.nodeType === TEXT_NODE) {
    return so < eo ? [{ node: sc as Text, s: so, e: eo }] : [];
  }
  const out: { node: Text; s: number; e: number }[] = [];
  const doc = range.commonAncestorContainer.ownerDocument!;
  const walker = doc.createTreeWalker(range.commonAncestorContainer, SHOW_TEXT);
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    const pos = range.comparePoint(n, 0);
    if (n !== sc && pos < 0) continue;
    if (n !== ec && pos > 0) break;
    const s = n === sc ? so : 0;
    const e = n === ec ? eo : n.data.length;
    if (s < e) out.push({ node: n, s, e });
  }
  return out;
}

/** Wrap each text segment of `range` in its own element from `make()`; safe across element boundaries. */
export function wrapRange(range: Range, make: () => HTMLElement): HTMLElement[] {
  const wrapped: HTMLElement[] = [];
  for (const { node, s, e } of segments(range)) {
    let target = node;
    if (e < target.data.length) target.splitText(e);
    if (s > 0) target = target.splitText(s);
    const el = make();
    target.parentNode!.insertBefore(el, target);
    el.appendChild(target);
    wrapped.push(el);
  }
  return wrapped;
}

/**
 * Wrap every ref. All ranges are resolved first against the pristine DOM, then wrapped from the
 * last to the first so earlier ranges are untouched by the text splitting. Returns how many
 * refs resolved and were wrapped.
 */
export function decorateRefs(doc: Document, refs: RefSpec[]): number {
  const body = bodyOf(doc);
  if (!body || !refs.length) return 0;
  const resolved: { ref: RefSpec; range: Range }[] = [];
  for (const ref of refs) {
    const a = domPoint(body, ref.start);
    const b = domPoint(body, ref.end);
    if (!a || !b) continue;
    const range = doc.createRange();
    try {
      range.setStart(a.node, a.utf16Offset);
      range.setEnd(b.node, b.utf16Offset);
    } catch {
      continue;
    }
    if (range.collapsed) continue;
    resolved.push({ ref, range });
  }
  resolved.sort((x, y) => x.range.compareBoundaryPoints(Range.START_TO_START, y.range));
  for (let i = resolved.length - 1; i >= 0; i--) {
    const { ref, range } = resolved[i];
    wrapRange(range, () => {
      const el = doc.createElement("span");
      el.className = ref.guessed ? "catena-ref catena-ref-guessed" : "catena-ref";
      el.setAttribute("data-ref", ref.id);
      return el;
    });
  }
  return resolved.length;
}

/** Remove every ref span (keeping its content) and re-merge text nodes so Locations resolve again. */
export function unwrapRefs(doc: Document): void {
  const spans = Array.from(doc.querySelectorAll("span.catena-ref"));
  if (!spans.length) return;
  for (const span of spans) {
    const parent = span.parentNode;
    if (!parent) continue;
    while (span.firstChild) parent.insertBefore(span.firstChild, span);
    parent.removeChild(span);
  }
  bodyOf(doc)?.normalize();
}

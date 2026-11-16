/**
 * Locations in the browser DOM, mirroring tools/catena_tools/dom.py and location.py.
 *
 * - `path` is below <body>; steps `tag[n]`, with `[n]` only when the parent has more
 *   than one element child of that (lowercased local) name.
 * - `text` is the 1-based index among the element's direct, non-empty text nodes
 *   (lxml's .text/.tail; empty pieces do not exist as nodes there).
 * - `offset` counts Unicode code points; DOM offsets are UTF-16 and always converted.
 */
import type { Location } from "./types";

const TEXT_NODE = 3;
const SHOW_ELEMENT = 1;

function local(el: Element): string {
  return el.localName.toLowerCase();
}

function childrenNamed(el: Element, tag: string): Element[] {
  return Array.from(el.children).filter((c) => local(c) === tag);
}

function isText(n: Node): n is Text {
  return n.nodeType === TEXT_NODE && (n as Text).data.length > 0;
}

function directTexts(el: Element): Text[] {
  return Array.from(el.childNodes).filter(isText);
}

/** The first element whose local name is body, like Python `_body`. */
export function bodyOf(doc: Document): Element | null {
  const walker = doc.createTreeWalker(doc, SHOW_ELEMENT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (local(n as Element) === "body") return n as Element;
  }
  return null;
}

function step(el: Element): string {
  const tag = local(el);
  const parent = el.parentElement;
  const same = parent ? childrenNamed(parent, tag) : [el];
  return same.length > 1 ? `/${tag}[${same.indexOf(el) + 1}]` : `/${tag}`;
}

/** Same rules as Python `dom._path`. */
export function pathOf(el: Element, body: Element): string {
  const steps: string[] = [];
  for (let cur: Element | null = el; cur && cur !== body; cur = cur.parentElement) steps.push(step(cur));
  return steps.reverse().join("");
}

const STEP = /^([^/[\]()]+)(?:\[(\d+)\])?$/;

/** Element at `path` below body (a step without `[n]` means the first); null if missing. */
export function resolvePath(body: Element, path: string): Element | null {
  if (path === "") return body;
  if (!path.startsWith("/")) return null;
  let cur: Element = body;
  for (const s of path.slice(1).split("/")) {
    const m = STEP.exec(s);
    if (!m) return null;
    const next = childrenNamed(cur, m[1].toLowerCase())[(m[2] ? Number(m[2]) : 1) - 1];
    if (!next) return null;
    cur = next;
  }
  return cur;
}

function width(s: string, i: number): number {
  const c = s.charCodeAt(i);
  if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
    const d = s.charCodeAt(i + 1);
    if (d >= 0xdc00 && d <= 0xdfff) return 2;
  }
  return 1;
}

/** UTF-16 index of code point offset `cp` in `s`; RangeError past the end. */
export function cpToUtf16(s: string, cp: number): number {
  if (cp < 0) throw new RangeError(`negative code point offset ${cp}`);
  let u = 0;
  for (let i = 0; i < cp; i++) {
    if (u >= s.length) throw new RangeError(`code point offset ${cp} outside string`);
    u += width(s, u);
  }
  return u;
}

/** Code points ending at or before UTF-16 index `u` (an index inside a pair rounds down). */
export function utf16ToCp(s: string, u: number): number {
  const end = Math.min(u, s.length);
  let cp = 0;
  for (let i = 0; i < end; cp++) {
    const w = width(s, i);
    if (i + w > end) break;
    i += w;
  }
  return cp;
}

export function locationAt(body: Element, node: Text, utf16Offset: number, spine: number, href: string): Location {
  const parent = node.parentElement;
  if (!parent) throw new Error("text node has no parent element");
  const idx = directTexts(parent).indexOf(node);
  if (idx < 0) throw new Error("empty text node has no location");
  return { spine, href, path: pathOf(parent, body), text: idx + 1, offset: utf16ToCp(node.data, utf16Offset) };
}

export function domPoint(body: Element, loc: Location): { node: Text; utf16Offset: number } | null {
  const el = resolvePath(body, loc.path);
  if (!el || loc.text < 1) return null;
  const node = directTexts(el)[loc.text - 1];
  if (!node) return null;
  try {
    return { node, utf16Offset: cpToUtf16(node.data, loc.offset) };
  } catch {
    return null;
  }
}

/** Range from start to (exclusive) end; null when either location does not resolve. */
export function rangeOf(doc: Document, start: Location, end: Location): Range | null {
  const body = bodyOf(doc);
  if (!body) return null;
  const a = domPoint(body, start);
  const b = domPoint(body, end);
  if (!a || !b) return null;
  const r = doc.createRange();
  r.setStart(a.node, a.utf16Offset);
  r.setEnd(b.node, b.utf16Offset);
  return r;
}

export function toXPointer(loc: Location): string {
  const ti = loc.text === 1 ? "" : `[${loc.text}]`;
  return `/body/DocFragment[${loc.spine + 1}]/body${loc.path}/text()${ti}.${loc.offset}`;
}

const XP = /^\/body\/DocFragment\[(\d+)\]\/body((?:\/[^/[\]()]+(?:\[\d+\])?)*)\/text\(\)(?:\[(\d+)\])?\.(\d+)$/;

export function fromXPointer(xp: string, spineHrefs: string[]): Location {
  const m = XP.exec(xp);
  if (!m) throw new Error(`unsupported xpointer: ${xp}`);
  const spine = Number(m[1]) - 1;
  if (spine < 0 || spine >= spineHrefs.length) throw new Error(`DocFragment out of range in ${xp}`);
  return { spine, href: spineHrefs[spine], path: m[2], text: Number(m[3] ?? 1), offset: Number(m[4]) };
}

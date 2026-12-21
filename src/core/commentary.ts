/**
 * Verse sections of a commentary (`sections.json`, written by the importer) and the safe rendering
 * of a section's text. Only an allow-list of elements is rebuilt, without attributes: nothing from
 * the book can run, load or style anything in Obsidian's own document.
 */
import { isNoteref } from "./footnotes";
import { bodyOf, domPoint } from "./location";
import type { Location, Ref } from "./types";

export type SectionPart = { start: Location; end: Location };
export type CommentarySection = { label: string; book: string; start: Location; parts: SectionPart[] };
export type SectionsFile = { book_id: string; style: string; sections: CommentarySection[]; verses: Record<string, number[]> };

export function sectionsForVerse(file: SectionsFile | null, key: string): CommentarySection[] {
  if (!file || !Object.prototype.hasOwnProperty.call(file.verses, key)) return [];
  return file.verses[key].map((i) => file.sections[i]).filter(Boolean);
}

export type Emphasis = { em: Set<string>; strong: Set<string> };

/** Classes a stylesheet makes italic or bold: converted books often have no <i> or <b>. */
export function emphasisClasses(css: string): Emphasis {
  const out: Emphasis = { em: new Set(), strong: new Set() };
  for (const m of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const italic = /font-style:\s*(italic|oblique)/i.test(m[2]);
    const bold = /font-weight:\s*(bold|[6-9]00)/i.test(m[2]);
    if (!italic && !bold) continue;
    for (const sel of m[1].split(",")) {
      const cls = /^\s*[\w-]*\.([\w-]+)\s*$/.exec(sel)?.[1];
      if (cls && italic) out.em.add(cls);
      if (cls && bold) out.strong.add(cls);
    }
  }
  return out;
}

export type RenderOptions = {
  emphasis: Emphasis;
  /** Effective references of the book; those outside the part are ignored. */
  refs: readonly Ref[];
  onRef: (ref: Ref) => void;
  /** `href` as written in the book, relative to the section's file. */
  onNote: (href: string, link: HTMLElement) => void;
};

const KEEP = new Set(["p", "div", "blockquote", "ul", "ol", "li", "dl", "dt", "dd", "pre", "table", "thead", "tbody",
  "tfoot", "tr", "td", "th", "caption", "em", "i", "b", "strong", "sup", "sub", "small", "br", "hr", "cite", "q", "u"]);
const DROP = new Set(["script", "style", "img", "image", "svg", "math", "video", "audio", "source", "iframe", "object",
  "embed", "link", "meta", "title", "head", "input", "button", "form", "select", "textarea", "template", "noscript", "canvas"]);
const HEADING = /^h[1-6]$/;

type Cut = { from: number; to: number; ref: Ref };

/** Append the text between `part.start` and `part.end` to `out`; false when it cannot be located. */
export function renderPart(out: HTMLElement, doc: Document, part: SectionPart, opts: RenderOptions): boolean {
  const body = bodyOf(doc);
  const a = body && domPoint(body, part.start);
  const b = body && domPoint(body, part.end);
  if (!body || !a || !b) return false;
  const range = doc.createRange();
  range.setStart(a.node, a.utf16Offset);
  range.setEnd(b.node, b.utf16Offset);
  if (range.collapsed) return false;
  const cuts = refCuts(body, range, part.start.spine, opts.refs);
  const make = out.ownerDocument;

  const text = (node: Text, into: Node, inLink: boolean) => {
    const from = node === a.node ? a.utf16Offset : 0;
    const to = node === b.node ? b.utf16Offset : node.data.length;
    let pos = from;
    for (const c of inLink ? [] : cuts.get(node) ?? []) {
      const s = Math.max(pos, c.from), e = Math.min(to, c.to);
      if (e <= s) continue;
      if (s > pos) into.appendChild(make.createTextNode(node.data.slice(pos, s)));
      const link = make.createElement("a");
      link.className = "catena-cm-ref";
      link.setAttribute("href", "#");
      link.textContent = node.data.slice(s, e);
      link.addEventListener("click", (ev) => { ev.preventDefault(); opts.onRef(c.ref); });
      into.appendChild(link);
      pos = e;
    }
    if (to > pos) into.appendChild(make.createTextNode(node.data.slice(pos, to)));
  };

  const walk = (parent: Node, into: Node, inLink: boolean) => {
    for (const n of Array.from(parent.childNodes)) {
      if (!range.intersectsNode(n)) continue;
      if (n.nodeType === 3 || n.nodeType === 4) { text(n as Text, into, inLink); continue; }
      if (n.nodeType !== 1) continue;
      const el = n as Element;
      const tag = el.localName.toLowerCase();
      if (DROP.has(tag)) continue;
      if (tag === "a" && el.hasAttribute("href") && isNoteref(el)) {
        const link = make.createElement("a");
        link.className = "catena-cm-note";
        link.setAttribute("href", "#");
        const href = el.getAttribute("href") ?? "";
        link.addEventListener("click", (ev) => { ev.preventDefault(); opts.onNote(href, link); });
        walk(el, link, true);
        if (link.textContent) into.appendChild(link);
        continue;
      }
      let target: Node = into;
      if (KEEP.has(tag) || HEADING.test(tag)) {
        const copy = make.createElement(HEADING.test(tag) ? "p" : tag);
        if (HEADING.test(tag)) copy.className = "catena-cm-heading";
        for (const k of tag === "td" || tag === "th" ? ["colspan", "rowspan"] : []) {
          const v = el.getAttribute(k);
          if (v && /^\d{1,2}$/.test(v)) copy.setAttribute(k, v);
        }
        target = into.appendChild(copy);
      }
      // class-based emphasis goes on inline elements only: a bold block is a heading of the book's own
      const cls = (el.getAttribute("class") ?? "").split(/\s+/);
      if (tag === "span" || tag === "a" || tag === "font") {
        if (cls.some((c) => opts.emphasis.strong.has(c))) target = target.appendChild(make.createElement("strong"));
        if (cls.some((c) => opts.emphasis.em.has(c))) target = target.appendChild(make.createElement("em"));
      }
      walk(el, target, inLink);
    }
  };
  walk(body, out, false);
  return true;
}

/** Per text node, the stretches that belong to a reference (in order). */
function refCuts(body: Element, range: Range, spine: number, refs: readonly Ref[]): Map<Text, Cut[]> {
  const out = new Map<Text, Cut[]>();
  const doc = body.ownerDocument;
  for (const ref of refs) {
    if (ref.start.spine !== spine) continue;
    const s = domPoint(body, ref.start);
    const e = domPoint(body, ref.end);
    if (!s || !e || range.comparePoint(s.node, s.utf16Offset) !== 0) continue;
    const add = (node: Text, from: number, to: number) => {
      if (to <= from) return;
      const list = out.get(node);
      if (list) list.push({ from, to, ref }); else out.set(node, [{ from, to, ref }]);
    };
    if (s.node === e.node) { add(s.node, s.utf16Offset, e.utf16Offset); continue; }
    const w = doc.createTreeWalker(body, 4);
    w.currentNode = s.node;
    add(s.node, s.utf16Offset, s.node.data.length);
    for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) {
      if (n === e.node) { add(n, 0, e.utf16Offset); break; }
      if (!(n.compareDocumentPosition(e.node) & 4)) break; // passed the end: malformed ref
      add(n, 0, n.data.length);
    }
  }
  for (const list of out.values()) list.sort((x, y) => x.from - y.from);
  return out;
}

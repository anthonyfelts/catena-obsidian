import { bdagRefs } from "../core/bdagRefs";
import { parseVerseKey } from "../core/verses";
import { wantsNewTab } from "./newTab";

/** Rebuild imported lexicon HTML as DOM, keeping only the importer's whitelist (never innerHTML). */
const TAGS = new Set(["div", "b", "i", "sup", "br", "span"]);
const SPAN_CLASSES = new Set(["catena-bdag-hw", "catena-bdag-pp", "catena-bdag-sense", "catena-bdag-greek"]);
const DROP = new Set(["script", "style"]);

function allowedClass(tag: string, cls: string): boolean {
  return (tag === "span" && SPAN_CLASSES.has(cls)) || (tag === "b" && cls === "catena-bdag-gloss");
}

type OnVerse = (key: string, newTab: boolean) => void;

function verseLink(text: string, key: string, onVerse: OnVerse): HTMLElement {
  const a = document.createElement("a");
  a.className = "catena-lex-ref";
  a.href = "#";
  a.textContent = text;
  a.onclick = (e) => { e.preventDefault(); onVerse(key, wantsNewTab(e)); };
  return a;
}

/** Turn the references in BDAG's text into links. One that crosses from bold to plain text becomes two links. */
export function linkBdagRefs(root: HTMLElement, exists: (book: string, chapter: number, verse: number) => boolean, onVerse: OnVerse): void {
  const nodes: Text[] = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) nodes.push(walk.currentNode as Text);
  const refs = bdagRefs(nodes.map((n) => n.data).join(""), exists);
  let from = 0;
  let next = 0; // refs are in order: skip those that ended before this node
  for (const node of nodes) {
    const { data } = node;
    const to = from + data.length;
    while (next < refs.length && refs[next].end <= from) next++;
    const parts: Node[] = [];
    let at = from;
    for (let i = next; i < refs.length && refs[i].start < to; i++) {
      const start = Math.max(refs[i].start, from);
      const end = Math.min(refs[i].end, to);
      if (start > at) parts.push(document.createTextNode(data.slice(at - from, start - from)));
      parts.push(verseLink(data.slice(start - from, end - from), refs[i].key, onVerse));
      at = end;
    }
    if (parts.length) {
      if (at < to) parts.push(document.createTextNode(data.slice(at - from)));
      node.replaceWith(...parts);
    }
    from = to;
  }
}

function copy(node: Node, out: HTMLElement, onVerse?: OnVerse): void {
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      out.appendChild(document.createTextNode(child.textContent ?? ""));
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      const el = child as Element;
      const tag = el.tagName.toLowerCase();
      if (DROP.has(tag)) continue;
      const key = tag === "a" && el.getAttribute("class") === "catena-lex-ref" ? el.getAttribute("data-key") : null;
      if (key && onVerse && parseVerseKey(key)) {
        out.appendChild(verseLink(el.textContent ?? "", key, onVerse));
        continue;
      }
      if (!TAGS.has(tag)) {
        if (tag !== "img") copy(el, out, onVerse); // unwrap unknown elements; void/embedded ones carry no text
        continue;
      }
      const made = document.createElement(tag);
      const cls = (el.getAttribute("class") ?? "").trim();
      if (allowedClass(tag, cls)) made.className = cls;
      copy(el, made, onVerse);
      out.appendChild(made);
    }
  }
}

export function buildBdagDom(html: string, parent: HTMLElement, onVerse?: OnVerse): void {
  const doc = new DOMParser().parseFromString(html, "text/html");
  copy(doc.body, parent, onVerse);
}

import { parseVerseKey } from "../core/verses";

/** Rebuild imported lexicon HTML as DOM, keeping only the importer's whitelist (never innerHTML). */
const TAGS = new Set(["div", "b", "i", "sup", "br", "span"]);
const SPAN_CLASSES = new Set(["catena-bdag-hw", "catena-bdag-pp", "catena-bdag-sense", "catena-bdag-greek"]);
const DROP = new Set(["script", "style"]);

function allowedClass(tag: string, cls: string): boolean {
  return (tag === "span" && SPAN_CLASSES.has(cls)) || (tag === "b" && cls === "catena-bdag-gloss");
}

type OnVerse = (key: string) => void;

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
        const a = document.createElement("a");
        a.className = "catena-lex-ref";
        a.href = "#";
        a.textContent = el.textContent;
        a.onclick = (e) => { e.preventDefault(); onVerse(key); };
        out.appendChild(a);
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

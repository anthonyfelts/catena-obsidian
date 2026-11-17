// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { bodyOf, locationAt } from "../src/core/location";
import { decorateRefs, unwrapRefs, wrapRange, type RefSpec } from "../src/ui/wrapRefs";

function load(html: string): Document {
  return new DOMParser().parseFromString(`<html><body>${html}</body></html>`, "application/xhtml+xml");
}
function spec(doc: Document, id: string, needle: string, guessed = false): RefSpec {
  const body = bodyOf(doc)!;
  const w = doc.createTreeWalker(body, 4);
  for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) {
    const i = n.data.indexOf(needle);
    if (i >= 0) return { id, guessed, start: locationAt(body, n, i, 0, "s.xhtml"), end: locationAt(body, n, i + needle.length, 0, "s.xhtml") };
  }
  throw new Error("needle not found " + needle);
}
const textOf = (doc: Document) => bodyOf(doc)!.textContent;
const segs = (doc: Document, id: string) =>
  Array.from(doc.querySelectorAll(`span.catena-ref[data-ref="${id}"]`)).map((e) => e.textContent).join("|");

describe("decorateRefs", () => {
  it("wraps a simple ref and leaves the text unchanged", () => {
    const doc = load("<p>See Rom. 8:28 for hope.</p>");
    const before = textOf(doc);
    expect(decorateRefs(doc, [spec(doc, "a", "Rom. 8:28")])).toBe(1);
    expect(textOf(doc)).toBe(before);
    expect(segs(doc, "a")).toBe("Rom. 8:28");
  });

  it("wraps a ref crossing an <i> boundary in one segment per text node", () => {
    const doc = load("<p>See <i>Dan.</i> 2:28 now</p>");
    const body = bodyOf(doc)!;
    const p = body.querySelector("p")!;
    const i = p.querySelector("i")!;
    // from "Dan." inside <i> to the end of " 2:28" in <p>'s tail
    const start = locationAt(body, i.firstChild as Text, 0, 0, "s.xhtml");
    const tail = i.nextSibling as Text;
    const end = locationAt(body, tail, 5, 0, "s.xhtml");
    const before = textOf(doc);
    expect(decorateRefs(doc, [{ id: "x", start, end, guessed: false }])).toBe(1);
    expect(textOf(doc)).toBe(before);
    expect(segs(doc, "x")).toBe("Dan.| 2:28");
    expect(i.querySelector("span.catena-ref")?.textContent).toBe("Dan.");
  });

  it("handles two refs in one paragraph, including adjacent ones", () => {
    const doc = load("<p>First Dan. 2:28 and then 22:7 end; John 3:16</p>");
    const before = textOf(doc);
    const specs = [spec(doc, "a", "Dan. 2:28"), spec(doc, "b", "22:7", true), spec(doc, "c", "John 3:16")];
    expect(decorateRefs(doc, specs)).toBe(3);
    expect(textOf(doc)).toBe(before);
    expect(segs(doc, "a")).toBe("Dan. 2:28");
    expect(segs(doc, "b")).toBe("22:7");
    expect(segs(doc, "c")).toBe("John 3:16");
    expect(doc.querySelector('[data-ref="b"]')!.classList.contains("catena-ref-guessed")).toBe(true);
    expect(doc.querySelector('[data-ref="a"]')!.classList.contains("catena-ref-guessed")).toBe(false);
  });

  it("order of input does not matter", () => {
    const doc = load("<p>A Dan. 2:28 B <i>x</i> 22:7 C</p>");
    const before = textOf(doc);
    decorateRefs(doc, [spec(doc, "b", "22:7"), spec(doc, "a", "Dan. 2:28")]);
    expect(textOf(doc)).toBe(before);
    expect(segs(doc, "a")).toBe("Dan. 2:28");
    expect(segs(doc, "b")).toBe("22:7");
  });

  it("skips refs whose location does not resolve", () => {
    const doc = load("<p>hello</p>");
    const bad: RefSpec = { id: "z", guessed: false, start: { spine: 0, href: "", path: "/nope", text: 1, offset: 0 }, end: { spine: 0, href: "", path: "/nope", text: 1, offset: 2 } };
    expect(decorateRefs(doc, [bad])).toBe(0);
  });

  it("unwrap restores the original structure so locations resolve again", () => {
    const doc = load("<p>A Dan. 2:28 B</p>");
    const html = bodyOf(doc)!.innerHTML;
    decorateRefs(doc, [spec(doc, "a", "Dan. 2:28")]);
    unwrapRefs(doc);
    expect(bodyOf(doc)!.innerHTML).toBe(html);
    expect(bodyOf(doc)!.querySelector("p")!.childNodes.length).toBe(1);
  });

  it("wrapRange on a partial selection does not throw", () => {
    const doc = load("<p>ab<b>cd</b>ef</p>");
    const p = bodyOf(doc)!.querySelector("p")!;
    const r = doc.createRange();
    r.setStart(p.firstChild!, 1);
    r.setEnd(p.lastChild!, 1);
    wrapRange(r, () => doc.createElement("span"));
    expect(textOf(doc)).toBe("abcdef");
  });

  it("decorates ~1000 refs well under a second", () => {
    const paras = Array.from({ length: 1000 }, (_, i) => `<p>Para ${i} cites Dan. 2:28 and more text here.</p>`).join("");
    const doc = load(paras);
    const specs = Array.from({ length: 1000 }, (_, i) => {
      const body = bodyOf(doc)!;
      const p = body.querySelectorAll("p")[i];
      const t = p.firstChild as Text;
      const k = t.data.indexOf("Dan.");
      return { id: `r${i}`, guessed: false, start: { spine: 0, href: "s", path: `/p[${i + 1}]`, text: 1, offset: k }, end: { spine: 0, href: "s", path: `/p[${i + 1}]`, text: 1, offset: k + 9 } };
    });
    const t0 = performance.now();
    expect(decorateRefs(doc, specs)).toBe(1000);
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(1000);
  });
});

// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { emphasisClasses, renderPart, sectionsForVerse, type SectionsFile } from "../src/core/commentary";
import type { Location, Ref } from "../src/core/types";

const docOf = (body: string) => new DOMParser().parseFromString(`<html xmlns="http://www.w3.org/1999/xhtml"><head><title>t</title></head><body>${body}</body></html>`, "application/xhtml+xml");
const at = (path: string, offset = 0, text = 1): Location => ({ spine: 3, href: "c.xhtml", path, text, offset });
const plain = { emphasis: { em: new Set<string>(), strong: new Set<string>() }, refs: [], onRef: () => {}, onNote: () => {} };
const render = (doc: Document, start: Location, end: Location, opts: object = {}) => {
  const out = document.createElement("div");
  const ok = renderPart(out, doc, { start, end }, { ...plain, ...opts });
  return { out, ok };
};

describe("sectionsForVerse", () => {
  const s = (label: string) => ({ label, book: "Matthew", start: at("/p"), parts: [] });
  const file: SectionsFile = { book_id: "b", style: "numbered", sections: [s("12:41-42"), s("12:43-45")], verses: { "Matthew 12:44": [1], "Matthew 12:41": [0, 9] } };
  it("finds a range by any verse in it", () => {
    expect(sectionsForVerse(file, "Matthew 12:44").map((x) => x.label)).toEqual(["12:43-45"]);
    expect(sectionsForVerse(file, "Matthew 12:46")).toEqual([]);
    expect(sectionsForVerse(null, "Matthew 12:44")).toEqual([]);
    expect(sectionsForVerse(file, "Matthew 12:41")).toHaveLength(1); // a bad index is ignored
    expect(sectionsForVerse(file, "constructor")).toEqual([]);
  });
});

describe("emphasisClasses", () => {
  it("reads italic and bold classes from a stylesheet", () => {
    const e = emphasisClasses("/* .no{font-style:italic} */ .calibre4 { font-style: italic } p.x, span.b1{font-weight:bold;color:red} .n{font-weight:normal} @media print{.q{font-style: oblique}}");
    expect([...e.em].sort()).toEqual(["calibre4", "q"]);
    expect([...e.strong].sort()).toEqual(["b1", "x"]);
  });
});

describe("renderPart", () => {
  it("renders the paragraphs from start to end and nothing after", () => {
    const doc = docOf("<p>before</p><div><span><b>43-45</b> This <i>tale</i>.</span></div><div>Wry.</div><div>Unwise.</div><div><b>46</b> Next.</div>");
    const { out, ok } = render(doc, at("/div[1]/span/b"), at("/div[3]", 7));
    expect(ok).toBe(true);
    expect([...out.children].map((e) => e.textContent)).toEqual(["43-45 This tale.", "Wry.", "Unwise."]);
    expect(out.querySelector("strong,b")!.textContent).toBe("43-45");
    expect(out.querySelector("em,i")!.textContent).toBe("tale");
  });

  it("keeps class-based emphasis and drops every attribute", () => {
    const doc = docOf('<p id="x" onclick="evil()" style="color:red"><span class="c4 z">it</span> <span class="b1">bo</span><a href="http://x.test/">out</a></p>');
    const { out } = render(doc, at("/p/span[1]"), at("/p/a", 3), { emphasis: { em: new Set(["c4"]), strong: new Set(["b1"]) } });
    expect(out.innerHTML).toBe("<p><em>it</em> <strong>bo</strong>out</p>");
  });

  it("drops scripts, styles, images, forms and svg", () => {
    const doc = docOf('<div>a<script>evil()</script><style>p{}</style><img src="http://x.test/i.png" onerror="evil()"/><svg xmlns="http://www.w3.org/2000/svg"><text>s</text></svg><iframe src="x"></iframe><button>b</button></div><p>z</p>');
    const { out } = render(doc, at("/div"), at("/p", 1));
    expect(out.textContent).toBe("az");
    expect(out.querySelector("script,style,img,svg,iframe,button")).toBeNull();
  });

  it("keeps tables and lists, unwraps unknown elements", () => {
    const doc = docOf('<table><tbody><tr><td colspan="2" class="q">1</td><td>2</td></tr></tbody></table><ul><li>x</li></ul><section><font>y</font></section>');
    const { out } = render(doc, at("/table/tbody/tr/td[1]"), at("/section/font", 1));
    expect(out.querySelector("td")!.getAttribute("colspan")).toBe("2");
    expect(out.querySelector("td")!.hasAttribute("class")).toBe(false);
    expect(out.querySelectorAll("li")).toHaveLength(1);
    expect(out.textContent).toBe("12xy");
  });

  it("cuts inside the first and last text nodes by code point", () => {
    const doc = docOf("<p>𝔊ab cdef</p>");
    expect(render(doc, at("/p", 1), at("/p", 6)).out.textContent).toBe("ab cd");
  });

  it("makes references clickable, also when one crosses elements", () => {
    const doc = docOf("<p>see v. 28 and <i>Mark</i> 3:4 now</p>");
    const r = (id: string, start: Location, end: Location): Ref => ({ id, start, end, label: id, target: { book: "Mark", chapter: 3, verse: 4, chapter_end: 3, verse_end: 4 }, confidence: "local", snippet: "" });
    const refs = [r("a", at("/p", 4), at("/p", 9)), r("b", at("/p/i"), at("/p", 4, 2)), { ...r("c", at("/p"), at("/p", 3)), start: { ...at("/p"), spine: 4 } }];
    const onRef = vi.fn();
    const { out } = render(doc, at("/p"), at("/p", 8, 2), { refs, onRef });
    const links = [...out.querySelectorAll<HTMLElement>("a.catena-cm-ref")];
    expect(links.map((l) => l.textContent)).toEqual(["v. 28", "Mark", " 3:4"]);
    expect(out.textContent).toBe("see v. 28 and Mark 3:4 now");
    links[1].click();
    expect(onRef.mock.calls[0][0].id).toBe("b");
  });

  it("turns note markers into links that call onNote with the original href", () => {
    const doc = docOf('<p>general.<a id="f1" href="notes.html#n1505"><sup>1505</sup></a> A <a href="c2.html#p">page 12</a></p>');
    const onNote = vi.fn();
    const { out } = render(doc, at("/p"), at("/p/a[2]", 7), { onNote });
    const a = out.querySelector<HTMLElement>("a.catena-cm-note")!;
    expect(a.textContent).toBe("1505");
    expect(a.querySelector("sup")).not.toBeNull();
    a.click();
    expect(onNote).toHaveBeenCalledWith("notes.html#n1505", a);
    expect(out.querySelectorAll("a")).toHaveLength(1);
  });

  it("reports a location that does not resolve", () => {
    const { ok, out } = render(docOf("<p>a</p>"), at("/p[9]"), at("/p", 1));
    expect(ok).toBe(false);
    expect(out.childNodes).toHaveLength(0);
  });
});

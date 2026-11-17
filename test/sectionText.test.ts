// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { bodyOf, rangeOf } from "../src/core/location";
import {
  buildSectionText, isBibleNoteAnchor, locateQuote, rangeCps, rangeQuote, sameQuote, selectorForRange,
} from "../src/core/sectionText";

const href = "s.xhtml";
function load(html: string): Document {
  return new DOMParser().parseFromString(
    `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body>${html}</body></html>`,
    "application/xhtml+xml",
  );
}
const loc = (path: string, offset: number, text = 1) => ({ spine: 0, href, path, text, offset });
function range(doc: Document, a: ReturnType<typeof loc>, b: ReturnType<typeof loc>): Range {
  const r = rangeOf(doc, a, b);
  if (!r) throw new Error("range did not resolve");
  return r;
}

describe("isBibleNoteAnchor", () => {
  it("matches the profile skip selectors and nothing else", () => {
    const doc = load(
      `<p><a id="a" epub:type="noteref" href="#n1">a</a><a id="b" class="fnref" href="#x">b</a>` +
      `<a id="c" class="x enref" href="#y">c</a><sup><a id="d" href="#f12">d</a></sup>` +
      `<sup><a id="e" href="#c3">e</a></sup><a id="f" href="#f1">f</a><span id="g" class="fnref">g</span></p>`,
    );
    const ids = Array.from(doc.querySelectorAll("[id]")).filter(isBibleNoteAnchor).map((e) => e.id);
    expect(ids).toEqual(["a", "b", "c", "d"]);
  });
});

describe("buildSectionText", () => {
  it("concatenates text nodes in document order, skipping excluded subtrees", () => {
    const doc = load(`<p>In the <b>beginning</b><sup><a href="#f1">a</a></sup> God</p><p>created</p>`);
    const body = bodyOf(doc)!;
    expect(buildSectionText(body).text).toBe("In the beginninga Godcreated");
    expect(buildSectionText(body, isBibleNoteAnchor).text).toBe("In the beginning Godcreated");
  });
});

describe("selection → quote selector", () => {
  it("Bible: strips a noteref inside the selection so the quote matches versemap text", () => {
    const doc = load(`<p>And we know<a epub:type="noteref" href="#n1">a</a> that God causes all things</p>`);
    const body = bodyOf(doc)!;
    // "we know" .. "God" crosses the noteref anchor (text nodes 1 and 2 of the <p>)
    const r = range(doc, loc("/p", 4), loc("/p", 9, 2));
    expect(r.toString()).toBe("we knowa that God");
    const st = buildSectionText(body, isBibleNoteAnchor);
    const sel = selectorForRange(st, r);
    expect(sel.quote).toBe("we know that God");
    expect(sel.prefix).toBe("And ");
    expect(sel.suffix).toBe(" causes all things");
  });

  it("book: plain range text (noterefs kept)", () => {
    const doc = load(`<p>See note<a epub:type="noteref" href="#n1">1</a> here</p>`);
    const st = buildSectionText(bodyOf(doc)!);
    expect(selectorForRange(st, range(doc, loc("/p", 4), loc("/p", 3, 2))).quote).toBe("note1 he");
  });

  it("a boundary inside an excluded anchor snaps to the next included text", () => {
    const doc = load(`<p>alpha<a class="fnref" href="#x">zz</a>beta</p>`);
    const st = buildSectionText(bodyOf(doc)!, isBibleNoteAnchor);
    const a = doc.querySelector("a")!.firstChild as Text;
    const r = doc.createRange();
    r.setStart(a, 1);
    r.setEnd(doc.querySelector("p")!.lastChild as Text, 2);
    expect(rangeCps(st, r)).toEqual({ startCp: 5, endCp: 7 });
    expect(rangeQuote(st, r)).toBe("be");
  });

  it("collapses whitespace runs (multi-paragraph selections render as one line in the note)", () => {
    const doc = load(`<p>end of one</p>\n    <p>start of two</p>`);
    const st = buildSectionText(bodyOf(doc)!);
    const sel = selectorForRange(st, range(doc, loc("/p[1]", 4), loc("/p[2]", 5)));
    expect(sel.quote).toBe("of one start");
  });

  it("offsets are code points (astral characters count once)", () => {
    const doc = load(`<p>a\u{1F600}b <i>cd</i></p>`);
    const st = buildSectionText(bodyOf(doc)!);
    const r = range(doc, loc("/p", 2), loc("/p/i", 1));
    expect(rangeCps(st, r)).toEqual({ startCp: 2, endCp: 5 });
    expect(rangeQuote(st, r)).toBe("b c");
  });
});

describe("sameQuote", () => {
  it("ignores whitespace differences only", () => {
    expect(sameQuote("a  b\n c", "a b c")).toBe(true);
    expect(sameQuote(" a b ", "a b")).toBe(true);
    expect(sameQuote("a b", "a c")).toBe(false);
  });
});

describe("locateQuote (re-anchoring uses the same text model as creation)", () => {
  it("round-trips a selection's selector to the same Locations", () => {
    const html = `<p>first <b>para</b> here</p><p>And we know<a epub:type="noteref" href="#n1">a</a> that God works</p>`;
    const doc = load(html);
    const body = bodyOf(doc)!;
    const st = buildSectionText(body, isBibleNoteAnchor);
    const sel = selectorForRange(st, range(doc, loc("/p[2]", 4), loc("/p[2]", 9, 2)));
    expect(locateQuote(st, sel, body, 0, href)).toEqual({ start: loc("/p[2]", 4), end: loc("/p[2]", 9, 2) });
  });

  it("finds the quote after the section changed (new paragraph inserted)", () => {
    const doc1 = load(`<p>alpha beta gamma</p>`);
    const st1 = buildSectionText(bodyOf(doc1)!);
    const sel = selectorForRange(st1, range(doc1, loc("/p", 6), loc("/p", 10)));
    const doc2 = load(`<p>new intro</p><p>alpha beta gamma</p>`);
    const body2 = bodyOf(doc2)!;
    const st2 = buildSectionText(body2);
    expect(rangeQuote(st2, range(doc2, loc("/p[1]", 6), loc("/p[1]", 9)))).not.toBe(sel.quote);
    expect(locateQuote(st2, sel, body2, 3, "t.xhtml")).toEqual({
      start: { spine: 3, href: "t.xhtml", path: "/p[2]", text: 1, offset: 6 },
      end: { spine: 3, href: "t.xhtml", path: "/p[2]", text: 1, offset: 10 },
    });
  });

  it("whitespace-collapsed quote spanning paragraphs is found again", () => {
    const doc = load(`<p>end of one</p>\n    <p>start of two</p>`);
    const body = bodyOf(doc)!;
    const st = buildSectionText(body);
    const sel = selectorForRange(st, range(doc, loc("/p[1]", 4), loc("/p[2]", 5)));
    const got = locateQuote(st, sel, body, 0, href)!;
    expect(got.start).toEqual(loc("/p[1]", 4));
    expect(got.end).toEqual(loc("/p[2]", 5));
  });

  it("null when absent", () => {
    const doc = load(`<p>nothing here</p>`);
    const body = bodyOf(doc)!;
    expect(locateQuote(buildSectionText(body), { quote: "absent", prefix: "", suffix: "" }, body, 0, href)).toBeNull();
  });
});

describe("repeated quotes with whitespace-variant context (scored on collapsed text)", () => {
  it("re-anchors to the right occurrence when NBSP/newline sit in its prefix/suffix", () => {
    const doc = load(`<p>x the word y</p><p>a the word\nb</p>`);
    const body = bodyOf(doc)!;
    const st = buildSectionText(body);
    const sel = selectorForRange(st, range(doc, loc("/p[2]", 2), loc("/p[2]", 10)));
    expect(sel.quote).toBe("the word");
    const got = locateQuote(st, sel, body, 0, href);
    expect(got).toEqual({ start: loc("/p[2]", 2), end: loc("/p[2]", 10) });
  });
  it("prefers the occurrence whose original had a whitespace run over an exact single-space twin", () => {
    const doc = load(`<p>q the word r</p><p>s the\n   word t</p>`);
    const body = bodyOf(doc)!;
    const st = buildSectionText(body);
    const sel = selectorForRange(st, range(doc, loc("/p[2]", 2), loc("/p[2]", 13)));
    expect(sel.quote).toBe("the word");
    expect(locateQuote(st, sel, body, 0, href)).toEqual({ start: loc("/p[2]", 2), end: loc("/p[2]", 13) });
  });
});

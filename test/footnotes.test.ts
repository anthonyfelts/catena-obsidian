// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { footnoteBlock, footnoteParagraphs, isNoteref } from "../src/core/footnotes";

const parse = (body: string) => new DOMParser().parseFromString(
  `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body>${body}</body></html>`,
  "application/xhtml+xml");

describe("isNoteref", () => {
  it("epub:type / role noteref", () => {
    const d = parse(`<p><a id="a" epub:type="noteref" href="n.html#f1">a</a><a id="b" role="doc-noteref" href="#f2">b</a></p>`);
    expect(isNoteref(d.getElementById("a")!)).toBe(true);
    expect(isNoteref(d.getElementById("b")!)).toBe(true);
  });
  it("Word-style superscript ftnref links (Beale)", () => {
    const d = parse(`<p><a id="_ftnref726" href="x_038.html#_ftn726"><sup>1</sup></a> text <a id="_ftnref727" href="x.html#_ftn727">LXX</a></p>`);
    expect(isNoteref(d.getElementById("_ftnref726")!)).toBe(true);
    expect(isNoteref(d.getElementById("_ftnref727")!)).toBe(true);
  });
  it("ordinary links and backlinks are not noterefs", () => {
    const d = parse(`<p><a id="toc" href="ch2.html#c2">Chapter 2</a><a id="back" epub:type="backlink" href="a.html#r1"><sup>1</sup></a><a id="nofrag" href="ch2.html"><sup>2</sup></a></p>`);
    for (const id of ["toc", "back", "nofrag"]) expect(isNoteref(d.getElementById(id)!), id).toBe(false);
  });
});

describe("footnoteBlock / footnoteParagraphs", () => {
  it("climbs from an inline backlink anchor to its footnote container", () => {
    const d = parse(`<div id="ftn726"><p><a id="_ftn726" href="a.html#_ftnref726"><sup>1 </sup></a>First para.</p><p>Second para.</p></div>`);
    const el = footnoteBlock(d.getElementById("_ftn726")!);
    expect(el?.getAttribute("id")).toBe("ftn726");
    expect(footnoteParagraphs(el!)).toEqual(["1 First para.", "Second para."]);
  });
  it("keeps a block target (aside/epub:type footnote) as is", () => {
    const d = parse(`<aside id="f0-1" epub:type="footnote"><p>Or <i>seed</i></p></aside><p>x</p>`);
    const el = footnoteBlock(d.getElementById("f0-1")!);
    expect(el?.getAttribute("id")).toBe("f0-1");
    expect(footnoteParagraphs(el!)).toEqual(["Or seed"]);
  });
  it("a bare paragraph target stays a paragraph (no climbing to body)", () => {
    const d = parse(`<p id="n1">Note one.</p><p id="n2">Note two.</p>`);
    const el = footnoteBlock(d.getElementById("n1")!);
    expect(footnoteParagraphs(el!)).toEqual(["Note one."]);
  });
});

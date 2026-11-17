// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { locationsOfRange, textBoundary } from "../src/core/rangeLocations";
import { bodyOf, rangeOf } from "../src/core/location";

const XHTML = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>t</title></head><body><p>ab<b>cd</b>e</p><p>𝔸x</p><div><img/></div></body></html>`;

function doc(): Document {
  return new DOMParser().parseFromString(XHTML, "application/xhtml+xml");
}

describe("textBoundary", () => {
  it("passes text points through", () => {
    const d = doc();
    const t = d.getElementsByTagName("p")[0].firstChild as Text;
    expect(textBoundary(t, 1)).toEqual({ node: t, offset: 1 });
  });
  it("element point -> start of next text", () => {
    const d = doc();
    const p = d.getElementsByTagName("p")[0];
    const b = d.getElementsByTagName("b")[0];
    expect(textBoundary(p, 1)).toEqual({ node: b.firstChild, offset: 0 });
  });
  it("end side: element point after last child -> end of previous text", () => {
    const d = doc();
    const p = d.getElementsByTagName("p")[0];
    expect(textBoundary(p, p.childNodes.length, "end")).toEqual({ node: p.lastChild, offset: 1 });
  });
  it("start side: element point after last child -> start of following text", () => {
    const d = doc();
    const [p1, p2] = Array.from(d.getElementsByTagName("p"));
    expect(textBoundary(p1, p1.childNodes.length, "start")).toEqual({ node: p2.firstChild, offset: 0 });
  });
  it("end side: element point at 0 -> end of preceding text", () => {
    const d = doc();
    const [p1, p2] = Array.from(d.getElementsByTagName("p"));
    expect(textBoundary(p2, 0, "end")).toEqual({ node: p1.lastChild, offset: 1 });
  });
  it("no text anywhere -> null", () => {
    const d = new DOMParser().parseFromString(
      `<html xmlns="http://www.w3.org/1999/xhtml"><body><div><img/></div></body></html>`, "application/xhtml+xml");
    expect(textBoundary(d.getElementsByTagName("div")[0], 0)).toBeNull();
  });
});

describe("locationsOfRange", () => {
  it("text range -> code-point locations that round-trip through rangeOf", () => {
    const d = doc();
    const p2 = d.getElementsByTagName("p")[1];
    const t = p2.firstChild as Text; // "𝔸x": 𝔸 is 2 UTF-16 units
    const r = d.createRange();
    r.setStart(d.getElementsByTagName("b")[0].firstChild!, 1);
    r.setEnd(t, 3);
    const got = locationsOfRange(r, bodyOf(d)!, 4, "OEBPS/a.xhtml")!;
    expect(got.start).toEqual({ spine: 4, href: "OEBPS/a.xhtml", path: "/p[1]/b", text: 1, offset: 1 });
    expect(got.end).toEqual({ spine: 4, href: "OEBPS/a.xhtml", path: "/p[2]", text: 1, offset: 2 });
    const back = rangeOf(d, got.start, got.end)!;
    expect(back.toString()).toBe(r.toString());
  });
  it("element-boundary range (selectNodeContents)", () => {
    const d = doc();
    const r = d.createRange();
    r.selectNodeContents(d.getElementsByTagName("p")[0]);
    const got = locationsOfRange(r, bodyOf(d)!, 0, "a")!;
    expect(got.start).toMatchObject({ path: "/p[1]", text: 1, offset: 0 });
    expect(got.end).toMatchObject({ path: "/p[1]", text: 2, offset: 1 });
  });
  it("range with no text -> null", () => {
    const d = doc();
    const r = d.createRange();
    r.selectNodeContents(d.getElementsByTagName("div")[0]);
    expect(locationsOfRange(r, bodyOf(d)!, 0, "a")).toBeNull();
  });
});

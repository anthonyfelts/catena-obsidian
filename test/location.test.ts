// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import fixtures from "./fixtures/locations.json";
import type { Location } from "../src/core/types";
import {
  bodyOf,
  cpToUtf16,
  domPoint,
  fromXPointer,
  locationAt,
  pathOf,
  rangeOf,
  resolvePath,
  toXPointer,
  utf16ToCp,
} from "../src/core/location";

type Point = { block_path: string; char_offset: number; location: Location; xpointer: string };
type Case = { name: string; xhtml: string; points: Point[] };
const cases = (fixtures as { cases: Case[] }).cases;

function parse(xhtml: string): Document {
  const doc = new DOMParser().parseFromString(xhtml, "application/xhtml+xml");
  if (doc.getElementsByTagName("parsererror").length) throw new Error("parse error");
  return doc;
}

function textNodes(el: Element): Text[] {
  const out: Text[] = [];
  const walk = (n: Node) => {
    for (const c of Array.from(n.childNodes)) {
      if (c.nodeType === 3 && (c as Text).data.length) out.push(c as Text);
      else if (c.nodeType === 1) walk(c);
    }
  };
  walk(el);
  return out;
}

/** Map a code-point offset in a block's text to (text node, utf16 offset) with Python's
 * boundary rule: a boundary belongs to the following segment, except end-of-block. */
function blockPoint(block: Element, cp: number): { node: Text; utf16Offset: number } {
  const nodes = textNodes(block);
  let pos = 0;
  for (const n of nodes) {
    const len = utf16ToCp(n.data, n.data.length);
    if (cp < pos + len) return { node: n, utf16Offset: cpToUtf16(n.data, cp - pos) };
    pos += len;
  }
  const last = nodes[nodes.length - 1];
  if (cp !== pos) throw new Error("offset outside block");
  return { node: last, utf16Offset: last.data.length };
}

function blockText(block: Element): string {
  return textNodes(block).map((n) => n.data).join("");
}

describe("location parity with Python fixtures", () => {
  it("has the required cases", () => {
    const names = cases.map((c) => c.name);
    for (const n of ["nested-inline", "repeated-siblings", "whitespace-tails", "astral", "nbsp-bom",
      "comment", "namespaced", "first-child-element", "same-tag-different-depths", "br",
      "entity-ref", "div-text-and-p"]) expect(names).toContain(n);
  });

  for (const c of cases) {
    describe(c.name, () => {
      it("matches every Python location and round-trips", () => {
        const doc = parse(c.xhtml);
        const body = bodyOf(doc)!;
        expect(body).toBeTruthy();
        for (const p of c.points) {
          const block = resolvePath(body, p.block_path)!;
          expect(block, p.block_path).toBeTruthy();
          expect(pathOf(block, body)).toBe(p.block_path);
          const { node, utf16Offset } = blockPoint(block, p.char_offset);
          const loc = locationAt(body, node, utf16Offset, 0, "x.xhtml");
          expect(loc, `${p.block_path}@${p.char_offset}`).toEqual(p.location);
          expect(toXPointer(loc)).toBe(p.xpointer);
          expect(fromXPointer(p.xpointer, ["x.xhtml"])).toEqual(p.location);
          const back = domPoint(body, p.location);
          expect(back, `${p.block_path}@${p.char_offset}`).not.toBeNull();
          expect(back!.node).toBe(node);
          expect(back!.utf16Offset).toBe(utf16Offset);
        }
      });

      it("rangeOf covers the expected block substrings", () => {
        const doc = parse(c.xhtml);
        const body = bodyOf(doc)!;
        const byBlock = new Map<string, Point[]>();
        for (const p of c.points) byBlock.set(p.block_path, [...(byBlock.get(p.block_path) ?? []), p]);
        for (const [path, pts] of byBlock) {
          const cps = Array.from(blockText(resolvePath(body, path)!));
          for (let i = 0; i < pts.length; i++) {
            for (let j = i; j < pts.length; j++) {
              const r = rangeOf(doc, pts[i].location, pts[j].location);
              expect(r).not.toBeNull();
              expect(r!.toString(), `${path} ${i}..${j}`).toBe(cps.slice(i, j).join(""));
            }
          }
        }
      });
    });
  }
});

describe("code point conversion", () => {
  const s = "a\u{1D50A}b\u{1D50A}";
  it("cpToUtf16", () => {
    expect([0, 1, 2, 3, 4].map((cp) => cpToUtf16(s, cp))).toEqual([0, 1, 3, 4, 6]);
    expect(() => cpToUtf16(s, 5)).toThrow(RangeError);
  });
  it("utf16ToCp", () => {
    expect([0, 1, 3, 4, 6].map((u) => utf16ToCp(s, u))).toEqual([0, 1, 2, 3, 4]);
    expect(utf16ToCp(s, 2)).toBe(1); // inside a surrogate pair -> before the character
  });
});

describe("xpointer", () => {
  const hrefs = ["a", "b", "c", "d"];
  const loc: Location = { spine: 3, href: "d", path: "/div/p[23]", text: 1, offset: 120 };
  it("round-trips the brief example", () => {
    expect(toXPointer(loc)).toBe("/body/DocFragment[4]/body/div/p[23]/text().120");
    expect(fromXPointer("/body/DocFragment[4]/body/div/p[23]/text().120", hrefs)).toEqual(loc);
  });
  it("handles text index", () => {
    const l2 = { ...loc, text: 3, offset: 0 };
    expect(toXPointer(l2)).toBe("/body/DocFragment[4]/body/div/p[23]/text()[3].0");
    expect(fromXPointer(toXPointer(l2), hrefs)).toEqual(l2);
  });
  it("throws on other shapes", () => {
    expect(() => fromXPointer("/body/DocFragment[4]/body/div/p[23]", hrefs)).toThrow();
    expect(() => fromXPointer("/body/DocFragment[9]/body/p/text().1", hrefs)).toThrow();
    expect(() => fromXPointer("/body/DocFragment[0]/body/p/text().1", hrefs)).toThrow();
    expect(() => fromXPointer("epubcfi(/6/4!/4/2/1:0)", hrefs)).toThrow();
  });
});

describe("domPoint misses", () => {
  const base: Location = { spine: 0, href: "x", path: "/p", text: 1, offset: 0 };
  it("returns null for missing path, text index or offset", () => {
    const doc = parse('<html xmlns="http://www.w3.org/1999/xhtml"><body><p>ab</p></body></html>');
    const body = bodyOf(doc)!;
    expect(domPoint(body, { ...base, path: "/div" })).toBeNull();
    expect(domPoint(body, { ...base, text: 2 })).toBeNull();
    expect(domPoint(body, { ...base, offset: 3 })).toBeNull();
    expect(domPoint(body, { ...base, offset: 2 })).not.toBeNull();
  });
});

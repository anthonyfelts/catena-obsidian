// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { bodyOf, pathOf } from "../src/core/location";
import type { Ref } from "../src/core/types";
import { annotateSection, clearAnnotations, stateOf, type CatenaAnnotation, type RefItem } from "../src/ui/refAnnotations";

const href = "s.xhtml";
function load(html: string): Document {
  return new DOMParser().parseFromString(`<html xmlns="http://www.w3.org/1999/xhtml"><body>${html}</body></html>`, "application/xhtml+xml");
}
function mkRef(id: string, p: number, offset: number, len: number, confidence: Ref["confidence"] = "named", text = 1): Ref {
  const path = `/p[${p}]`;
  const loc = (o: number) => ({ spine: 0, href, path, text, offset: o });
  return { id, start: loc(offset), end: loc(offset + len), label: "x", confidence, snippet: "",
    target: { book: "Daniel", chapter: 2, verse: 28, chapter_end: 2, verse_end: 28 } };
}
const stubHost = () => {
  const calls: { a: CatenaAnnotation; remove?: boolean }[] = [];
  return { calls, addAnnotation: (a: CatenaAnnotation, remove?: boolean) => { calls.push({ a, remove }); } };
};
const cfiFor = (i: number, r: Range) => `epubcfi(/6/${i}!${pathOf(r.startContainer.parentElement!, bodyOf(r.startContainer.ownerDocument!)!)}:${r.startOffset}-${r.endOffset})`;

describe("annotateSection", () => {
  it("leaves the section document byte-identical", async () => {
    const doc = load("<p>See <i>Dan.</i> 2:28 and 22:7 now</p><p>John 3:16</p>");
    const before = new XMLSerializer().serializeToString(doc);
    const host = stubHost();
    const items: RefItem[] = [
      { ref: mkRef("a", 1, 0, 3), state: "certain" },
      { ref: mkRef("b", 1, 10, 4, "default", 2), state: "guessed" },
      { ref: mkRef("c", 2, 0, 9), state: "removed" },
    ];
    const map = await annotateSection(host, doc, 0, items, cfiFor);
    expect(new XMLSerializer().serializeToString(doc)).toBe(before);
    expect(map.size).toBe(3);
    expect(host.calls).toHaveLength(3);
    expect(host.calls.map((c) => c.a.catena.state)).toEqual(["certain", "guessed", "removed"]);
    for (const [cfi, id] of map) expect(host.calls.find((c) => c.a.value === cfi)!.a.catena.refId).toBe(id);
  });

  it("skips refs of other spines and unresolvable ones", async () => {
    const doc = load("<p>hello world</p>");
    const other = mkRef("o", 1, 0, 3); other.start.spine = 5;
    const bad = mkRef("bad", 9, 0, 3);
    const host = stubHost();
    const map = await annotateSection(host, doc, 0, [{ ref: other, state: "certain" }, { ref: bad, state: "certain" }, { ref: mkRef("ok", 1, 0, 5), state: "certain" }], cfiFor);
    expect([...map.values()]).toEqual(["ok"]);
  });

  it("clearAnnotations removes by cfi", () => {
    const host = stubHost();
    clearAnnotations(host, ["c1", "c2"]);
    expect(host.calls.map((c) => [c.a.value, c.remove])).toEqual([["c1", true], ["c2", true]]);
  });

  it("stateOf maps confidence", () => {
    expect(stateOf(mkRef("a", 1, 0, 1, "named"), false)).toBe("certain");
    expect(stateOf(mkRef("a", 1, 0, 1, "list"), false)).toBe("certain");
    expect(stateOf(mkRef("a", 1, 0, 1, "local"), false)).toBe("guessed");
    expect(stateOf(mkRef("a", 1, 0, 1, "named"), true)).toBe("removed");
  });

  it("builds annotations for 1000 refs in under a second and does not touch the DOM", async () => {
    const doc = load(Array.from({ length: 1000 }, (_, i) => `<p>Para ${i} cites Dan. 2:28 and more.</p>`).join(""));
    const before = new XMLSerializer().serializeToString(doc);
    const items = Array.from({ length: 1000 }, (_, i) => {
      const k = `Para ${i} cites `.length;
      return { ref: mkRef(`r${i}`, i + 1, k, 9), state: "certain" as const };
    });
    const host = stubHost();
    const t0 = performance.now();
    const map = await annotateSection(host, doc, 0, items, cfiFor);
    const ms = performance.now() - t0;
    expect(map.size).toBe(1000);
    expect(ms).toBeLessThan(process.env.CI ? 5000 : 1000); // shared test computers are slow
    expect(new XMLSerializer().serializeToString(doc)).toBe(before);
  });
});

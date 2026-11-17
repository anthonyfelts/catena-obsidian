import { describe, expect, it } from "vitest";
import { hitTest, hitsAt, layerAt } from "../src/core/hittest";

const r = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
describe("hitTest", () => {
  const entries = [
    { id: "multi", rects: [r(100, 10, 300, 30), r(0, 30, 80, 50)] }, // wraps onto 2 lines
    { id: "single", rects: [r(120, 10, 160, 30)] },
  ];
  it("hits each rect of a multi-line ref", () => {
    expect(hitTest(entries, 250, 20)?.id).toBe("multi");
    expect(hitTest(entries, 40, 40)?.id).toBe("multi");
    expect(hitTest(entries, 40, 40)?.rect).toEqual(r(0, 30, 80, 50));
  });
  it("misses between the lines' gap and outside", () => {
    expect(hitTest(entries, 150, 40)).toBeNull();
    expect(hitTest(entries, 90, 20)).toBeNull();
    expect(hitTest(entries, 1000, 1000)).toBeNull();
  });
  it("prefers the last-added overlapping entry", () => {
    expect(hitTest(entries, 130, 20)?.id).toBe("single");
  });
  it("uses half-open edges (left/top inclusive, right/bottom exclusive)", () => {
    expect(hitTest(entries, 100, 10)?.id).toBe("multi");
    expect(hitTest(entries, 300, 20)).toBeNull();
    expect(hitTest(entries, 250, 30)).toBeNull();
  });
  it("handles empty input", () => {
    expect(hitTest([], 1, 1)).toBeNull();
    expect(hitTest([{ id: "a", rects: [] }], 1, 1)).toBeNull();
  });
});

describe("layerAt (highlights win over reference links)", () => {
  const hl = [{ id: "h1", rects: [r(0, 0, 100, 20)] }];
  const refs = [{ id: "ref1", rects: [r(50, 0, 80, 20)] }, { id: "ref2", rects: [r(200, 0, 260, 20)] }];
  const layers = [{ name: "highlight" as const, entries: hl }, { name: "ref" as const, entries: refs }];
  it("a highlight overlapping a ref wins even though the ref was added later", () => {
    expect(layerAt(layers, 60, 10)).toEqual({ name: "highlight", hit: { id: "h1", rect: r(0, 0, 100, 20) } });
  });
  it("a ref outside any highlight is hit", () => {
    expect(layerAt(layers, 210, 10)?.name).toBe("ref");
    expect(layerAt(layers, 210, 10)?.hit.id).toBe("ref2");
  });
  it("nothing under the point", () => {
    expect(layerAt(layers, 150, 10)).toBeNull();
    expect(layerAt([], 1, 1)).toBeNull();
  });
});

describe("hitsAt (every entry under the point, topmost first)", () => {
  it("lists overlapping entries", () => {
    const es = [{ id: "a", rects: [r(0, 0, 100, 20)] }, { id: "b", rects: [r(50, 0, 80, 20)] }, { id: "c", rects: [r(200, 0, 300, 20)] }];
    expect(hitsAt(es, 60, 10)).toEqual(["b", "a"]);
    expect(hitsAt(es, 10, 10)).toEqual(["a"]);
    expect(hitsAt(es, 150, 10)).toEqual([]);
  });
});

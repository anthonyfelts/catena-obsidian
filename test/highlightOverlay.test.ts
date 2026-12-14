// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
// @ts-ignore untyped vendored ES module
import * as CFI from "../vendor/foliate-js/epubcfi.js";
import {
  HIGHLIGHT_COLORS, colorOf, drawHighlight, highlightValue, isHighlightValue, sectionSpan,
} from "../src/ui/highlightOverlay";

const cfi = "epubcfi(/6/28!/4/2/10,/1:412,/1:498)";

describe("highlight annotation values (namespaced apart from reference links)", () => {
  it("differs from the plain CFI a reference link would use for the same range", () => {
    const v = highlightValue(cfi);
    expect(v).not.toBe(cfi);
    expect(isHighlightValue(v)).toBe(true);
    expect(isHighlightValue(cfi)).toBe(false);
  });
  it("still passes foliate's CFI test and parses to the identical CFI (so resolveNavigation draws the same range)", () => {
    const v = highlightValue(cfi);
    expect(CFI.isCFI.test(v)).toBe(true);
    expect(CFI.parse(v)).toEqual(CFI.parse(cfi));
    const point = "epubcfi(/6/4!/4/2/1:7)";
    expect(CFI.parse(highlightValue(point))).toEqual(CFI.parse(point));
  });
  it("is idempotent", () => {
    expect(highlightValue(highlightValue(cfi))).toBe(highlightValue(cfi));
  });
});

describe("colorOf", () => {
  const colors = { yellow: "#fff3a3", green: "#c5f0a4", blue: "#a9d6ff", pink: "#ffc1da", purple: "#dcc6ff" };
  it("maps names through settings, passes CSS colours through, falls back to yellow", () => {
    expect(colorOf("green", colors)).toBe("#c5f0a4");
    expect(colorOf("#123456", colors)).toBe("#123456");
    expect(colorOf("orange", colors)).toBe("#fff3a3");
  });
});

describe("drawHighlight", () => {
  it("one filled rect per client rect", () => {
    const g = drawHighlight("#ff0")([{ left: 1, top: 2, bottom: 12, width: 30 }, { left: 0, top: 12, bottom: 22, width: 5 }]);
    const rects = Array.from(g.querySelectorAll("rect"));
    expect(rects).toHaveLength(2);
    expect(rects[0].getAttribute("x")).toBe("1");
    expect(rects[0].getAttribute("height")).toBe("10");
    expect(g.getAttribute("fill")).toBe("#ff0");
  });
  it("blends under the text: multiply in light themes, screen in dark, on the group and its overlay layer", async () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const light = drawHighlight("#ff0", false)([{ left: 0, top: 0, bottom: 1, width: 1 }]);
    svg.append(light);
    await Promise.resolve();
    expect((light as SVGElement).style.mixBlendMode).toBe("multiply");
    expect(svg.style.mixBlendMode).toBe("multiply");
    const dark = drawHighlight("#ff0", true)([{ left: 0, top: 0, bottom: 1, width: 1 }]);
    expect((dark as SVGElement).style.mixBlendMode).toBe("screen");
  });
});

describe("grey highlight colour", () => {
  it("is offered last in the swatch list", () => {
    expect(HIGHLIGHT_COLORS[HIGHLIGHT_COLORS.length - 1]).toBe("grey");
  });
  it("orange follows yellow", () => {
    expect(HIGHLIGHT_COLORS).toEqual(["yellow", "orange", "green", "blue", "pink", "purple", "grey"]);
  });
});

describe("sectionSpan (highlights spanning spine items are clipped per section)", () => {
  const L = (spine: number, offset: number) => ({ spine, href: `s${spine}`, path: "/p", text: 1, offset });
  it("whole range in one section", () => {
    expect(sectionSpan(L(2, 1), L(2, 5), 2)).toEqual({ start: L(2, 1), end: L(2, 5) });
    expect(sectionSpan(L(2, 1), L(2, 5), 3)).toBeNull();
  });
  it("start, middle and end sections", () => {
    expect(sectionSpan(L(2, 1), L(4, 5), 2)).toEqual({ start: L(2, 1), end: "end" });
    expect(sectionSpan(L(2, 1), L(4, 5), 3)).toEqual({ start: "start", end: "end" });
    expect(sectionSpan(L(2, 1), L(4, 5), 4)).toEqual({ start: "start", end: L(4, 5) });
    expect(sectionSpan(L(2, 1), L(4, 5), 5)).toBeNull();
  });
});

// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", () => {
  class Base { constructor(..._a: unknown[]) {} }
  return {
    ItemView: Base, Notice: Base, Modal: Base, Menu: Base,
    debounce: (f: () => void) => Object.assign(f, { run: f, cancel: () => {} }),
    setIcon: () => {},
  };
});

const parse = (body: string) => new DOMParser().parseFromString(
  `<html xmlns="http://www.w3.org/1999/xhtml"><body>${body}</body></html>`, "application/xhtml+xml");

describe("visibleLocation (currentLocation)", () => {
  it("takes the index from the rendered doc owning the range (lastLocation has no index)", async () => {
    const { visibleLocation } = await import("../src/ui/ReaderView");
    const doc = parse("<p>one</p><p>two words</p>");
    const range = doc.createRange();
    range.setStart(doc.getElementsByTagName("p")[1].firstChild!, 4);
    const view = {
      // shape of view.js lastLocation: {...progress, tocItem, pageItem, cfi, range}
      lastLocation: { cfi: "epubcfi(/6/8!/4/4/1:4)", fraction: 0.3, section: { current: 9, total: 12 }, range },
      renderer: { getContents: () => [{ index: 3, doc }] },
      book: { sections: [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "OEBPS/ch3.xhtml" }] },
    };
    expect(visibleLocation(view as never)).toEqual({ spine: 3, href: "OEBPS/ch3.xhtml", path: "/p[2]", text: 1, offset: 4 });
  });
  it("falls back to section.current when no rendered doc is reported", async () => {
    const { visibleLocation } = await import("../src/ui/ReaderView");
    const doc = parse("<p>abc</p>");
    const range = doc.createRange();
    range.setStart(doc.getElementsByTagName("p")[0].firstChild!, 1);
    const view = {
      lastLocation: { cfi: "x", section: { current: 1, total: 2 }, range },
      renderer: { getContents: () => [] },
      book: { sections: [{ id: "a" }, { id: "b.html" }] },
    };
    expect(visibleLocation(view as never)).toMatchObject({ spine: 1, href: "b.html", path: "/p", offset: 1 });
  });
  it("null without a range or view", async () => {
    const { visibleLocation } = await import("../src/ui/ReaderView");
    expect(visibleLocation(undefined)).toBeNull();
    expect(visibleLocation({ lastLocation: null, renderer: { getContents: () => [] }, book: { sections: [] } } as never)).toBeNull();
  });
});

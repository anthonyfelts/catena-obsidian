import { describe, expect, it } from "vitest";
import { deepLink, parseDeepLink, parseVerseKey } from "../src/core/deeplink";
import type { Location } from "../src/core/types";

const loc: Location = { spine: 6, href: "text/part0002_split_001.html", path: "/p[5]", text: 2, offset: 1 };

describe("parseVerseKey", () => {
  it("parses canonical keys", () => {
    expect(parseVerseKey("Psalms 23:1")).toEqual({ book: "Psalms", chapter: 23, verse: 1 });
    expect(parseVerseKey("1 John 3:16")).toEqual({ book: "1 John", chapter: 3, verse: 16 });
  });
  it("canonicalizes aliases", () => {
    expect(parseVerseKey("Ps 23:1")).toEqual({ book: "Psalms", chapter: 23, verse: 1 });
  });
  it("rejects malformed keys", () => {
    for (const s of ["", "Psalms 23", "Psalms 0:1", "Psalms 23:0", "Nowhere 1:1", "Psalms 23:1-3", "Psalms a:b"]) {
      expect(parseVerseKey(s), s).toBeNull();
    }
  });
});

describe("parseDeepLink", () => {
  it("book only", () => {
    expect(parseDeepLink({ action: "catena", book: "beale" })).toEqual({ bookId: "beale" });
  });
  it("href (with fragment)", () => {
    expect(parseDeepLink({ action: "catena", book: "beale", href: "NIGTC-Revelation_split_013.html#p1" }))
      .toEqual({ bookId: "beale", target: { href: "NIGTC-Revelation_split_013.html#p1" } });
  });
  it("cfi", () => {
    const cfi = "epubcfi(/6/14!/4/2,/1:0,/1:5)";
    expect(parseDeepLink({ book: "b", cfi })).toEqual({ bookId: "b", target: { cfi } });
  });
  it("loc as decoded JSON (what Obsidian passes)", () => {
    expect(parseDeepLink({ book: "nasb2020", loc: JSON.stringify(loc) }))
      .toEqual({ bookId: "nasb2020", target: { loc } });
  });
  it("loc still URL-encoded", () => {
    expect(parseDeepLink({ book: "nasb2020", loc: encodeURIComponent(JSON.stringify(loc)) }))
      .toEqual({ bookId: "nasb2020", target: { loc } });
  });
  it("verse, canonicalized", () => {
    expect(parseDeepLink({ book: "nasb2020", verse: "Ps 23:1" }))
      .toEqual({ bookId: "nasb2020", target: { verse: "Psalms 23:1" } });
  });
  it("invalid input -> null", () => {
    const bad: Record<string, string>[] = [
      {},
      { book: "" },
      { href: "a.html" },
      { book: "b", cfi: "not-a-cfi" },
      { book: "b", loc: "{oops" },
      { book: "b", loc: JSON.stringify({ ...loc, offset: -1 }) },
      { book: "b", loc: JSON.stringify({ ...loc, text: 0 }) },
      { book: "b", loc: JSON.stringify({ spine: 1, href: "x" }) },
      { book: "b", loc: JSON.stringify({ ...loc, offset: 1.5 }) },
      { book: "b", verse: "Nowhere 1:1" },
      { book: "b", href: "" },
      { book: "b", href: "a.html", cfi: "epubcfi(/6/2)" },
    ];
    for (const p of bad) expect(parseDeepLink(p), JSON.stringify(p)).toBeNull();
  });
});

describe("deepLink", () => {
  const roundtrip = (url: string) => {
    expect(url.startsWith("obsidian://catena?")).toBe(true);
    const params = Object.fromEntries(new URLSearchParams(url.slice("obsidian://catena?".length)));
    return parseDeepLink(params);
  };
  it("round-trips every target kind", () => {
    expect(roundtrip(deepLink("b", { loc }))).toEqual({ bookId: "b", target: { loc } });
    expect(roundtrip(deepLink("b", { href: "OEBPS/ch 1.xhtml#x" }))).toEqual({ bookId: "b", target: { href: "OEBPS/ch 1.xhtml#x" } });
    expect(roundtrip(deepLink("b", { cfi: "epubcfi(/6/4!/4/2:3)" }))).toEqual({ bookId: "b", target: { cfi: "epubcfi(/6/4!/4/2:3)" } });
    expect(roundtrip(deepLink("b", { verse: "Psalms 23:1" }))).toEqual({ bookId: "b", target: { verse: "Psalms 23:1" } });
    expect(roundtrip(deepLink("b"))).toEqual({ bookId: "b" });
  });
});

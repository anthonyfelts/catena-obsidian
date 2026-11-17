import { describe, it, expect } from "vitest";
import { quoteSelector, findQuote } from "../src/core/anchor";

const cps = (s: string) => Array.from(s);

describe("quoteSelector", () => {
  it("takes 32 code points each side", () => {
    const text = "a".repeat(40) + "QUOTE" + "b".repeat(40);
    const s = quoteSelector(text, 40, 45);
    expect(s.quote).toBe("QUOTE");
    expect(s.prefix).toBe("a".repeat(32));
    expect(s.suffix).toBe("b".repeat(32));
  });
  it("clamps at block edges", () => {
    const s = quoteSelector("abcQUOTEdef", 3, 8);
    expect(s).toEqual({ quote: "QUOTE", prefix: "abc", suffix: "def" });
  });
  it("counts astral characters as one code point", () => {
    const text = "😀".repeat(40) + "Q" + "🎉".repeat(40);
    const s = quoteSelector(text, 40, 41);
    expect(s.quote).toBe("Q");
    expect(cps(s.prefix)).toHaveLength(32);
    expect(cps(s.suffix)).toHaveLength(32);
    expect(s.prefix).toBe("😀".repeat(32));
    expect(s.suffix).toBe("🎉".repeat(32));
  });
  it("astral inside the quote uses code point offsets", () => {
    const s = quoteSelector("x😀y😀z", 1, 4);
    expect(s.quote).toBe("😀y😀");
    expect(s.prefix).toBe("x");
    expect(s.suffix).toBe("z");
  });
});

describe("findQuote", () => {
  it("finds a unique exact quote", () => {
    expect(findQuote("one two three", { quote: "two", prefix: "", suffix: "" })).toEqual({ startCp: 4, endCp: 7 });
  });
  it("prefers the prefix/suffix match when the quote occurs twice", () => {
    const text = "alpha FOO beta ... gamma FOO delta";
    const second = text.lastIndexOf("FOO");
    expect(findQuote(text, { quote: "FOO", prefix: "gamma ", suffix: " delta" }))
      .toEqual({ startCp: second, endCp: second + 3 });
    expect(findQuote(text, { quote: "FOO", prefix: "alpha ", suffix: " beta" }))
      .toEqual({ startCp: 6, endCp: 9 });
  });
  it("is null when ambiguous without prefix/suffix agreement", () => {
    expect(findQuote("FOO and FOO", { quote: "FOO", prefix: "zzz", suffix: "yyy" })).toBeNull();
    expect(findQuote("FOO and FOO", { quote: "FOO", prefix: "", suffix: "" })).toBeNull();
  });
  it("a unique quote wins even when prefix/suffix drifted", () => {
    expect(findQuote("see FOO here", { quote: "FOO", prefix: "old ", suffix: " old" })).toEqual({ startCp: 4, endCp: 7 });
  });
  it("is null when absent or quote empty", () => {
    expect(findQuote("abc", { quote: "zzz", prefix: "", suffix: "" })).toBeNull();
    expect(findQuote("abc", { quote: "", prefix: "", suffix: "" })).toBeNull();
  });
  it("returns code point offsets with astral text", () => {
    const text = "😀😀 hello 😀 world";
    expect(findQuote(text, { quote: "world", prefix: "", suffix: "" })).toEqual({ startCp: 11, endCp: 16 });
  });
  it("whitespace-normalized fallback returns offsets in the original text", () => {
    const text = "intro  the   whole\n of   it ends";
    const r = findQuote(text, { quote: "the whole of it", prefix: "intro ", suffix: " ends" });
    expect(r).not.toBeNull();
    expect(text.slice(r!.startCp, r!.endCp)).toBe("the   whole\n of   it");
  });
  it("whitespace fallback with astral characters", () => {
    const text = "😀  a \n b";
    const r = findQuote(text, { quote: "a b", prefix: "", suffix: "" })!;
    expect(cps(text).slice(r.startCp, r.endCp).join("")).toBe("a \n b");
  });
  it("whitespace fallback ambiguity still null", () => {
    expect(findQuote("a  b ... a   b", { quote: "a b", prefix: "", suffix: "" })).toBeNull();
  });
});

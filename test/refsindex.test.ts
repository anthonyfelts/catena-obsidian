import { describe, expect, it } from "vitest";
import { bibleSourceLabel, citationsFor, effectiveRefs, isGuessed, matchOverrides, parseRefId, targetLabel } from "../src/core/refsindex";
import type { CitesFile, Confidence, Override, Ref, Target } from "../src/core/types";

const loc = (spine: number, path: string, text = 1, offset = 0) => ({ spine, href: `s${spine}.xhtml`, path, text, offset });
const tgt = (book: string, chapter: number, verse: number, verse_end = verse): Target =>
  ({ book, chapter, verse, chapter_end: chapter, verse_end });
function mk(id: string, label: string, target: Target, confidence: Confidence = "named"): Ref {
  const p = parseRefId(id);
  return { id, start: loc(p.spine, p.path, p.text, p.offset), end: loc(p.spine, p.path, p.text, p.offset + 5), label, target, confidence, snippet: "" };
}

describe("parseRefId", () => {
  it("parses simple ids", () => {
    expect(parseRefId("3:/p[2]:1:17")).toEqual({ spine: 3, path: "/p[2]", text: 1, offset: 17 });
  });
  it("keeps ':' inside the path (epub:switch)", () => {
    expect(parseRefId("12:/div/epub:switch/p:2:40")).toEqual({ spine: 12, path: "/div/epub:switch/p", text: 2, offset: 40 });
  });
  it("handles an empty path", () => {
    expect(parseRefId("0::1:5")).toEqual({ spine: 0, path: "", text: 1, offset: 5 });
  });
});

describe("isGuessed", () => {
  it("is true only for default/local", () => {
    expect(["named", "list", "default", "local"].map((c) => isGuessed({ confidence: c as Confidence }))).toEqual([false, false, true, true]);
  });
});

describe("effectiveRefs", () => {
  const a = mk("1:/p[1]:1:10", "Dan. 2:28", tgt("Daniel", 2, 28), "named");
  const b = mk("1:/p[1]:1:40", "22:7", tgt("Revelation", 22, 7), "default");
  const c = mk("2:/p[3]:1:0", "John 3:16", tgt("John", 3, 16), "list");
  it("returns refs unchanged without overrides", () => {
    expect(effectiveRefs([a, b, c], [])).toEqual([a, b, c]);
  });
  it("raw refs with two identical labels in one block: one remove override drops exactly one", () => {
    const x1 = mk("1:/p[1]:1:3", "22:7", tgt("Revelation", 22, 7), "default");
    const x2 = mk("1:/p[1]:1:20", "22:7", tgt("Revelation", 22, 7), "default");
    const ov: Override[] = [{ ref_id: x2.id, label: "22:7", action: "remove", target: null }];
    expect(effectiveRefs([x1, x2, c], ov).map((r) => r.id)).toEqual([x1.id, c.id]);
    const cites: CitesFile = { "Revelation 22:7": [x1.id, x2.id] };
    expect(citationsFor("Revelation 22:7", [{ bookId: "b", cites, refs: [x1, x2], overrides: ov }]).map((h) => h.ref.id)).toEqual([x1.id]);
  });
  it("removes by ref_id", () => {
    const ov: Override[] = [{ ref_id: b.id, label: b.label, action: "remove", target: null }];
    expect(effectiveRefs([a, b, c], ov).map((r) => r.id)).toEqual([a.id, c.id]);
  });
  it("retargets by ref_id and marks the ref owner-confirmed", () => {
    const ov: Override[] = [{ ref_id: b.id, label: b.label, action: "retarget", target: tgt("Daniel", 7, 13) }];
    const out = effectiveRefs([a, b, c], ov);
    expect(out[1]).toMatchObject({ id: b.id, label: "22:7", confidence: "named", target: tgt("Daniel", 7, 13) });
    expect(out[0]).toEqual(a);
  });
  it("falls back to same spine+path+label when the id has moved", () => {
    const moved = mk("1:/p[1]:1:42", "22:7", tgt("Revelation", 22, 7), "default");
    const ov: Override[] = [{ ref_id: b.id, label: "22:7", action: "retarget", target: tgt("Daniel", 7, 13) }];
    const out = effectiveRefs([a, moved, c], ov);
    expect(out[1].target).toEqual(tgt("Daniel", 7, 13));
    expect(out[1].confidence).toBe("named");
  });
  it("does not fall back across a different label, path or spine", () => {
    const other = [mk("1:/p[1]:1:42", "other", tgt("X", 1, 1)), mk("1:/p[2]:1:40", "22:7", tgt("X", 1, 1)), mk("2:/p[1]:1:40", "22:7", tgt("X", 1, 1))];
    const ov: Override[] = [{ ref_id: b.id, label: "22:7", action: "remove", target: null }];
    expect(effectiveRefs(other, ov)).toEqual(other);
  });
  it("an exact id match wins over a fallback and a fallback override is used once", () => {
    const x = mk("1:/p[1]:1:42", "22:7", tgt("R", 1, 1));
    const ov: Override[] = [{ ref_id: "1:/p[1]:1:40", label: "22:7", action: "remove", target: null }];
    expect(effectiveRefs([x, mk("1:/p[1]:1:60", "22:7", tgt("R", 1, 1))], ov).map((r) => r.id)).toEqual(["1:/p[1]:1:60"]);
  });
  it("matchOverrides exposes the matching override per ref id", () => {
    const ov: Override = { ref_id: b.id, label: b.label, action: "remove", target: null };
    expect(matchOverrides([a, b], [ov]).get(b.id)).toBe(ov);
    expect(matchOverrides([a, b], [ov]).has(a.id)).toBe(false);
  });
});

describe("citationsFor", () => {
  const r1 = mk("1:/p[1]:1:10", "Dan. 2:28", tgt("Daniel", 2, 28), "named");
  const r2 = mk("1:/p[1]:1:40", "22:7", tgt("Revelation", 22, 7), "default");
  const cites: CitesFile = { "Daniel 2:28": [r1.id], "Revelation 22:7": [r2.id] };
  const book = (bookId: string, overrides: Override[] = []) => ({ bookId, cites, refs: [r1, r2], overrides });
  it("merges books", () => {
    expect(citationsFor("Daniel 2:28", [book("a"), book("b")]).map((c) => c.bookId)).toEqual(["a", "b"]);
    expect(citationsFor("Daniel 2:28", [book("a")])[0].ref.id).toBe(r1.id);
  });
  it("drops a removed ref", () => {
    const ov: Override[] = [{ ref_id: r1.id, label: r1.label, action: "remove", target: null }];
    expect(citationsFor("Daniel 2:28", [book("a", ov)])).toEqual([]);
  });
  it("moves a retargeted ref to its new keys (including ranges)", () => {
    const ov: Override[] = [{ ref_id: r2.id, label: r2.label, action: "retarget", target: tgt("Daniel", 7, 13, 14) }];
    const bk = book("a", ov);
    expect(citationsFor("Revelation 22:7", [bk])).toEqual([]);
    expect(citationsFor("Daniel 7:13", [bk]).map((c) => c.ref.id)).toEqual([r2.id]);
    expect(citationsFor("Daniel 7:14", [bk]).map((c) => c.ref.id)).toEqual([r2.id]);
    expect(citationsFor("Daniel 7:15", [bk])).toEqual([]);
    expect(citationsFor("Daniel 7:13", [bk])[0].ref.confidence).toBe("named");
  });
  it("handles cross-chapter retarget ranges", () => {
    const ov: Override[] = [{ ref_id: r2.id, label: r2.label, action: "retarget", target: { book: "Revelation", chapter: 2, verse: 20, chapter_end: 3, verse_end: 2 } }];
    const bk = book("a", ov);
    expect(citationsFor("Revelation 2:29", [bk])).toHaveLength(1);
    expect(citationsFor("Revelation 3:2", [bk])).toHaveLength(1);
    expect(citationsFor("Revelation 3:3", [bk])).toHaveLength(0);
    expect(citationsFor("Revelation 2:19", [bk])).toHaveLength(0);
  });
  it("returns nothing for a malformed key", () => {
    expect(citationsFor("nonsense", [book("a")])).toEqual([]);
  });
});

describe("targetLabel", () => {
  it("formats single, verse range and cross-chapter targets", () => {
    expect(targetLabel(tgt("Daniel", 2, 28))).toBe("Daniel 2:28");
    expect(targetLabel(tgt("Daniel", 2, 28, 30))).toBe("Daniel 2:28–30");
    expect(targetLabel({ book: "Revelation", chapter: 2, verse: 1, chapter_end: 3, verse_end: 22 })).toBe("Revelation 2:1–3:22");
  });
});

describe("bibleSourceLabel", () => {
  it("names the book once for a same-chapter range", () => {
    expect(bibleSourceLabel("NASB 2020", ["Romans 8:28", "Romans 8:29"])).toBe("NASB 2020, Romans 8:28–29");
  });
  it("cross-chapter range", () => {
    expect(bibleSourceLabel("NASB 2020", ["Romans 8:38", "Romans 8:39", "Romans 9:1", "Romans 9:2"])).toBe("NASB 2020, Romans 8:38–9:2");
  });
  it("single verse and no verses", () => {
    expect(bibleSourceLabel("ESV 2007", ["Psalms 23:1"])).toBe("ESV 2007, Psalms 23:1");
    expect(bibleSourceLabel("ESV 2007", [])).toBe("ESV 2007");
  });
  it("across books keeps both names", () => {
    expect(bibleSourceLabel("NKJV", ["Jude 1:25", "Revelation 1:1"])).toBe("NKJV, Jude 1:25–Revelation 1:1");
  });
});

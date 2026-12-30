import { describe, it, expect } from "vitest";
import { normalize, bare, shard, lookupLexicon } from "../src/core/greek";
import { Store, type VaultIO } from "../src/core/store";

function io(files: Record<string, string>): VaultIO {
  const nf = (p: string) => new Error("ENOENT " + p);
  return {
    read: async (p) => { if (!(p in files)) throw nf(p); return files[p]; },
    readBinary: async (p) => { throw nf(p); },
    exists: async (p) => p in files || Object.keys(files).some((k) => k.startsWith(p + "/")),
    list: async () => [],
    write: async () => {}, rename: async () => {}, remove: async () => {}, trash: async () => {},
    mkdir: async () => {}, process: async () => "",
  };
}

describe("normalize", () => {
  it("matches the Python vectors", () => {
    expect(normalize("Βίβλος,")).toBe(normalize("βίβλος"));
    expect(normalize("καὶ")).toBe(normalize("καί"));
    expect(normalize("ἄμμον.¶").endsWith("ν")).toBe(true);
    expect(normalize("πτωχός").endsWith("σ")).toBe(true);
    expect(normalize("λόγος").endsWith("σ")).toBe(true);
    expect(normalize("ΛΟΓΟΣ").endsWith("σ")).toBe(true);
    expect(normalize("ΛΌΓΟΣ").endsWith("σ")).toBe(true);
    expect(bare("ΛΟΓΟΣ")).toBe("λογοσ");
    expect(bare("ἀγάπη")).toBe("αγαπη");
  });
  it("shards", () => {
    expect(shard("ἀγάπη")).toBe("alpha");
    expect(shard("ωδη")).toBe("omega");
    expect(shard("abc")).toBe("other");
  });
});

const E = (h: string) => [{ headword: h, html: `<p>${h}</p>` }];
const files = () => ({
  "_system/lexicons/bdag/index.json": JSON.stringify({
    bare: { λογοσ: [normalize("λόγος")], αγαπη: [normalize("ἀγάπη")], αγαπαω: [normalize("ἀγαπάω")], αγαπητοσ: [normalize("ἀγαπητός")], βιβλοσ: [normalize("βίβλος"), normalize("βιβλός")] },
    tagnt: { [normalize("ἀγαπῶ")]: normalize("ἀγαπάω") },
  }),
  "_system/lexicons/bdag/entries/alpha.json": JSON.stringify({
    [normalize("ἀγαπάω")]: E("ἀγαπάω"), [normalize("ἀγάπη")]: E("ἀγάπη"), [normalize("ἀγαπητός")]: E("ἀγαπητός"),
  }),
  "_system/lexicons/bdag/entries/lambda.json": JSON.stringify({ [normalize("λόγος")]: E("λόγος") }),
});

describe("lookupLexicon", () => {
  it("returns null when BDAG is not imported", async () => {
    expect(await lookupLexicon(new Store(io({})), "bdag", "λόγος")).toBeNull();
  });
  it("uses the tagnt map first", async () => {
    const r = await lookupLexicon(new Store(io(files())), "bdag", "ἀγαπῶ");
    expect(r!.entries[0].headword).toBe("ἀγαπάω");
  });
  it("falls back to a direct key", async () => {
    const r = await lookupLexicon(new Store(io(files())), "bdag", "ἀγάπη");
    expect(r!.entries[0].headword).toBe("ἀγάπη");
  });
  it("falls back to a single bare match", async () => {
    const r = await lookupLexicon(new Store(io(files())), "bdag", "Λόγος");
    expect(r!.entries[0].headword).toBe("λόγος");
  });
  it("returns sorted candidates when nothing matches", async () => {
    const r = await lookupLexicon(new Store(io(files())), "bdag", "αγαπξζ");
    expect(r!.entries).toEqual([]);
    expect(r!.candidates).toEqual([normalize("ἀγαπάω"), normalize("ἀγαπητός"), normalize("ἀγάπη")].sort());
  });
  it("caps candidates at 10", async () => {
    const bareMap: Record<string, string[]> = {};
    for (let i = 0; i < 15; i++) bareMap["αγαπ" + String.fromCharCode(0x3b1 + i)] = ["k" + String(i).padStart(2, "0")];
    const f = { "_system/lexicons/bdag/index.json": JSON.stringify({ bare: bareMap, tagnt: {} }) };
    const r = await lookupLexicon(new Store(io(f)), "bdag", "αγαπξξ");
    expect(r!.candidates).toHaveLength(10);
  });
});

describe("Store greek loaders", () => {
  it("greekChapter is null when absent, parsed when present", async () => {
    const s = new Store(io({ "_system/greek/tagnt/chapters/Mark/1.json": '{"1":[]}' }));
    expect(await s.greekChapter("1 Corinthians", 1)).toBeNull();
    expect(await s.greekChapter("Mark", 1)).toEqual({ "1": [] });
    expect(await s.lemmaShard("alpha")).toBeNull();
    expect(await s.lexiconIndex("bdag")).toBeNull();
    expect(await s.lexiconShard("bdag", "alpha")).toBeNull();
  });
});

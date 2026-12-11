import { describe, it, expect } from "vitest";
import { lookupKey, lookup, type DictIndex, type DictArticleInfo } from "../src/core/dictionary";
import { Store, type VaultIO } from "../src/core/store";

const KEY_CASES: [string, string][] = [
  ["Apollos", "apollos"],
  ["‘Ajjul, Tell el-", "ajjul tell el"],
  ["Chisloth-Tabor", "chisloth tabor"],
  ["  Day   of Atonement ", "day of atonement"],
  ["Ṣidon", "sidon"],
  ["Ḥebron", "hebron"],
  ["Kittim’s", "kittims"],
  ["Apollos,", "apollos"],
  ["ʿAin Feshkha", "ain feshkha"],
  ["Tel-Abib", "tel abib"],
  ["a˓b˒c", "abc"],
  ["a˃b˂c", "a b c"],
  ["Straße", "straße"],
];
it.each(KEY_CASES)("lookupKey %s", (raw, key) => expect(lookupKey(raw)).toBe(key));

const info = (title: string): DictArticleInfo => ({ title, category: null, number: null, authors: [], shard: "a", stub: false });
const IDX: DictIndex = {
  articles: { "apollos-person": info("Apollos"), "mary-person-1": info("Mary"), "mary-person-2": info("Mary"), "pharisee": info("Pharisee"), "atonement-day-of": info("Atonement, Day of"), "mehuman-person": info("Mehuman") },
  keys: { apollos: ["apollos-person"], mary: ["mary-person-1", "mary-person-2"], pharisee: ["pharisee"], "day of atonement": ["atonement-day-of"], "atonement day of": ["atonement-day-of"], mehuman: ["mehuman-person"] },
  redirects: { abagtha: "mehuman" }, parts: {},
};
describe("lookup", () => {
  it("exact", () => expect(lookup(IDX, "Apollos")).toEqual({ kind: "article", id: "apollos-person" }));
  it("trims punctuation", () => expect(lookup(IDX, ' "Apollos," \n')).toEqual({ kind: "article", id: "apollos-person" }));
  it("redirect", () => expect(lookup(IDX, "Abagtha")).toEqual({ kind: "article", id: "mehuman-person" }));
  it("plural", () => expect(lookup(IDX, "Pharisees")).toEqual({ kind: "article", id: "pharisee" }));
  it("singular selection finds plural key", () => {
    const idx: DictIndex = { articles: { pharisees: info("Pharisees") }, keys: { pharisees: ["pharisees"] }, redirects: {}, parts: {} };
    expect(lookup(idx, "Pharisee")).toEqual({ kind: "article", id: "pharisees" });
  });
  it("leading article", () => expect(lookup(IDX, "the Day of Atonement")).toEqual({ kind: "article", id: "atonement-day-of" }));
  it("candidates", () => expect(lookup(IDX, "Mary")).toEqual({ kind: "candidates", ids: ["mary-person-1", "mary-person-2"] }));
  it("prototype keys are not entries", () => {
    for (const t of ["constructor", "toString", "__proto__", "hasOwnProperty"]) expect(lookup(IDX, t).kind).toBe("none");
  });
  it("empty id list falls through to the redirect", () => {
    const idx: DictIndex = { ...IDX, keys: { ...IDX.keys, abagtha: [] }, redirects: { abagtha: "mehuman" } };
    expect(lookup(idx, "Abagtha")).toEqual({ kind: "article", id: "mehuman-person" });
  });
  it("redirect source written into keys with several ids gives candidates", () => {
    const idx: DictIndex = { ...IDX, keys: { ...IDX.keys, marie: ["mary-person-1", "mehuman-person"] } };
    expect(lookup(idx, "Marie")).toEqual({ kind: "candidates", ids: ["mary-person-1", "mehuman-person"] });
  });
  it("none with suggestions", () => expect(lookup(IDX, "Apo")).toEqual({ kind: "none", term: "Apo", suggestions: ["apollos-person"] }));
  it("none falls back to first word", () => {
    const r = lookup(IDX, "Apollos zzz");
    expect(r).toEqual({ kind: "none", term: "Apollos zzz", suggestions: ["apollos-person"] });
  });
});

describe("store loaders", () => {
  const files: Record<string, string> = {
    "_system/dictionaries/abd/index.json": JSON.stringify(IDX),
    "_system/dictionaries/abd/articles/a.json": JSON.stringify({ x: {} }),
    "_system/dictionaries/abd/cites/1 Samuel.json": JSON.stringify({ "1 Samuel 1:1": [] }),
    "_system/dictionaries/abd/manifest.json": JSON.stringify({ title: "ABD" }),
  };
  const nf = (p: string) => new Error("ENOENT " + p);
  const vio = {
    read: async (p: string) => { if (!(p in files)) throw nf(p); return files[p]; },
    readBinary: async (p: string) => { throw nf(p); },
    exists: async (p: string) => p in files,
    list: async () => [],
    write: async () => {}, rename: async () => {}, remove: async () => {}, trash: async () => {}, mkdir: async () => {}, process: async () => "",
  } as unknown as VaultIO;
  it("loads and returns null when absent", async () => {
    const s = new Store(vio);
    expect((await s.dictIndex())?.redirects).toEqual({ abagtha: "mehuman" });
    expect(await s.dictShard("a")).toEqual({ x: {} });
    expect(await s.dictShard("zz")).toBeNull();
    expect(await s.dictCites("1 Samuel")).toEqual({ "1 Samuel 1:1": [] });
    expect(await s.dictCites("Romans")).toBeNull();
    expect(await s.dictManifest()).toEqual({ title: "ABD" });
  });
});

/** Greek data types, lookup normalization (mirrors Python `catena_tools.greek`) and lexicon lookup. */
import type { Store } from "./store";

export type GreekWord = { surface: string; translit: string; clean: string; lemma: string; strongs: string; morph: string; gloss: string };
export type GreekChapter = Record<string, GreekWord[]>;
export type LemmaInfo = { lemma: string; gloss: string; strongs: string[]; count: number; occ: [string, number][] };
/** Folder names in `_system/lexicons`, in the order they are shown. */
export const LEXICONS = ["bdag", "abbott-smith"] as const;
export type LexiconId = (typeof LEXICONS)[number];
export const LEXICON_NAMES: Record<LexiconId, string> = { bdag: "BDAG", "abbott-smith": "Abbott-Smith" };
export type BdagEntry = { headword: string; html: string };
export type BdagIndex = { bare: Record<string, string[]>; tagnt: Record<string, string> };

const NAMES = ("alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho " +
  "sigma tau upsilon phi chi psi omega").split(" ");
const LETTERS = "αβγδεζηθικλμνξοπρστυφχψω";
const SHARDS: Record<string, string> = {};
[...LETTERS].forEach((c, i) => { SHARDS[c] = NAMES[i]; });

const KEEP = /[\p{M}\p{Script=Greek}]/u;

/** NFC; only Greek letters and combining marks; ς -> σ; grave -> acute; lowercase. */
export function normalize(s: string): string {
  let t = [...s.normalize("NFC")].filter((ch) => KEEP.test(ch)).join("");
  t = t.toLowerCase().replace(/ς/g, "σ"); // lowercase first: it turns a final Σ into ς
  return t.normalize("NFD").replace(/̀/g, "́").normalize("NFC");
}

/** `normalize` with every combining mark dropped. */
export function bare(s: string): string {
  return normalize(s).normalize("NFD").replace(/\p{M}/gu, "");
}

/** ASCII name of the first base letter of `bare(key)`, else "other". */
export function shard(key: string): string {
  const b = bare(key);
  return b ? SHARDS[[...b][0]] ?? "other" : "other";
}

/** Resolve a lemma to a lexicon's entries: tagnt map, then direct key, then a single bare match. */
export async function lookupLexicon(store: Store, id: LexiconId, lemma: string): Promise<{ entries: BdagEntry[]; candidates: string[] } | null> {
  const index = await store.lexiconIndex(id);
  if (!index) return null;
  const norm = normalize(lemma);
  const b = bare(lemma);
  const fetch = async (key: string): Promise<BdagEntry[]> => {
    const entries = (await store.lexiconShard(id, shard(key)))?.[key];
    return entries && entries.length ? entries : [];
  };
  const mapped = index.tagnt[norm];
  if (mapped) { const e = await fetch(mapped); if (e.length) return { entries: e, candidates: [] }; }
  const direct = await fetch(norm);
  if (direct.length) return { entries: direct, candidates: [] };
  const hits = index.bare[b] ?? [];
  if (hits.length === 1) { const e = await fetch(hits[0]); if (e.length) return { entries: e, candidates: [] }; }
  const letters = [...b];
  const prefix = letters.length > 2 ? letters.slice(0, -2).join("") : b;
  const cands = new Set<string>();
  if (prefix) for (const [k, keys] of Object.entries(index.bare)) if (k.startsWith(prefix)) keys.forEach((x) => cands.add(x));
  return { entries: [], candidates: [...cands].sort().slice(0, 10) };
}

/** Bible dictionary types and lookup (mirrors Python `catena_tools.dictionary` lookup_key). */

/** The dictionaries Catena can import, in the order they are searched. */
export const DICTIONARIES = ["abd", "tyndale"] as const;
export type DictionaryId = (typeof DICTIONARIES)[number];
export const DICTIONARY_NAMES: Record<DictionaryId, string> = {
  abd: "Anchor Bible Dictionary",
  tyndale: "Tyndale Open Bible Dictionary",
};
export type DictRef = { start: number; end: number; label: string; target: { book: string; chapter: number; verse: number; chapter_end?: number; verse_end?: number } };
/** "table" blocks carry a caption in `text` and cells in `rows` (split from the print layout; may be ragged). */
export type DictBlock = { type: "h" | "p" | "table"; text: string; level?: number; refs?: DictRef[]; /** Links to other articles, where the source has them. */ links?: { start: number; end: number; id: string }[]; rows?: string[][] };
export type DictArticle = { title: string; category: string | null; authors: string[]; outline: string[]; blocks: DictBlock[]; bibliography: string[]; stub: boolean; parts: string[] };
export type DictArticleInfo = { title: string; category: string | null; number: string | null; authors: string[]; shard: string; stub: boolean };
export type DictIndex = { articles: Record<string, DictArticleInfo>; keys: Record<string, string[]>; redirects?: Record<string, string>; parts: Record<string, string[]> };
export type DictCite = { id: string; block: number; start: number; end: number; label: string; snippet: string };
export type LookupResult =
  | { kind: "article"; id: string }
  | { kind: "candidates"; ids: string[] }
  | { kind: "none"; term: string; suggestions: string[] };

const DROPPED = /[ʾʿ˓˒‘’'`]/g;

/** NFKD, drop marks and modifier quotes, lowercase, non-alphanumerics to spaces, collapse. */
export function lookupKey(s: string): string {
  return s.normalize("NFKD").replace(/\p{M}/gu, "").replace(DROPPED, "").toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
}

export function variants(q: string): string[] {
  const forms = (x: string) => [x, x.replace(/es$/, ""), x.replace(/s$/, ""), x + "s", x + "es"];
  const out = forms(q);
  const stripped = q.replace(/^(the|an|a) /, "");
  if (stripped !== q) out.push(...forms(stripped));
  return out.filter((v, i) => v && out.indexOf(v) === i);
}

export function lookup(index: DictIndex, term: string): LookupResult {
  const q = lookupKey(term);
  for (const v of variants(q)) {
    // redirect sources are written into `keys` at import; `redirects` is only a fallback for older data
    const own = (m: Record<string, unknown> | undefined, k: string) => (m && Object.prototype.hasOwnProperty.call(m, k) ? m[k] : undefined);
    const direct = own(index.keys, v);
    const r = own(index.redirects, v);
    const via = typeof r === "string" ? own(index.keys, r) : undefined;
    const ids = Array.isArray(direct) && direct.length ? (direct as string[]) : Array.isArray(via) ? (via as string[]) : undefined;
    if (ids && ids.length) return ids.length === 1 ? { kind: "article", id: ids[0] } : { kind: "candidates", ids: [...ids] };
  }
  const suggest = (prefix: string): string[] => {
    const found = new Set<string>();
    if (prefix) for (const [k, ids] of Object.entries(index.keys)) if (k.startsWith(prefix)) ids.forEach((id) => found.add(id));
    const title = (id: string) => index.articles[id]?.title ?? id;
    return [...found].sort((a, b) => title(a).localeCompare(title(b)) || (a < b ? -1 : 1)).slice(0, 10);
  };
  let suggestions = suggest(q);
  if (!suggestions.length) suggestions = suggest(q.split(" ")[0]);
  return { kind: "none", term, suggestions };
}

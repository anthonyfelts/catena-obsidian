import { utf16ToCp } from "./location";

export type QuoteSelector = { quote: string; prefix: string; suffix: string };
const CONTEXT_CP = 32;

/** Quote plus up to 32 code points of context each side. Offsets are code points. */
export function quoteSelector(blockText: string, startCp: number, endCp: number): QuoteSelector {
  const cps = Array.from(blockText);
  return {
    quote: cps.slice(startCp, endCp).join(""),
    prefix: cps.slice(Math.max(0, startCp - CONTEXT_CP), startCp).join(""),
    suffix: cps.slice(endCp, endCp + CONTEXT_CP).join(""),
  };
}

/** UTF-16 index of the single best occurrence of `quote` in `text`, or null (none / ambiguous). */
function pick(text: string, quote: string, prefix: string, suffix: string): { found: number; at: number | null } {
  const hits: number[] = [];
  for (let i = text.indexOf(quote); i >= 0; i = text.indexOf(quote, i + 1)) hits.push(i);
  if (hits.length === 0) return { found: 0, at: null };
  if (hits.length === 1) return { found: 1, at: hits[0] };
  const score = (i: number) =>
    (prefix !== "" && text.slice(0, i).endsWith(prefix) ? 1 : 0) +
    (suffix !== "" && text.startsWith(suffix, i + quote.length) ? 1 : 0);
  const scored = hits.map((i) => ({ i, s: score(i) }));
  const best = Math.max(...scored.map((x) => x.s));
  const top = scored.filter((x) => x.s === best);
  return { found: hits.length, at: best > 0 && top.length === 1 ? top[0].i : null };
}

/** Collapse whitespace runs to one space; map each UTF-16 unit of the result to its source code point index. */
function normalize(text: string): { norm: string; cpAt: number[] } {
  let norm = "";
  const cpAt: number[] = [];
  let cp = 0;
  let inWs = false;
  for (const ch of text) {
    if (/\s/.test(ch)) {
      if (!inWs) { norm += " "; cpAt.push(cp); inWs = true; }
    } else {
      inWs = false;
      norm += ch;
      for (let k = 0; k < ch.length; k++) cpAt.push(cp);
    }
    cp++;
  }
  return { norm, cpAt };
}
const collapse = (s: string) => s.replace(/\s+/g, " ");

/**
 * Locate a quote in `sectionText`; offsets are code points in the original text.
 * Exact quote with matching prefix/suffix preferred, else the unique exact quote,
 * else (when absent) the same rules on whitespace-collapsed text; otherwise null.
 */
export function findQuote(sectionText: string, sel: QuoteSelector): { startCp: number; endCp: number } | null {
  if (sel.quote === "") return null;
  const exact = pick(sectionText, sel.quote, sel.prefix, sel.suffix);
  if (exact.found > 0) {
    if (exact.at === null) return null;
    const startCp = utf16ToCp(sectionText, exact.at);
    return { startCp, endCp: startCp + Array.from(sel.quote).length };
  }
  const q = collapse(sel.quote).trim();
  if (q === "") return null;
  const { norm, cpAt } = normalize(sectionText);
  const loose = pick(norm, q, collapse(sel.prefix), collapse(sel.suffix));
  if (loose.at === null) return null;
  return { startCp: cpAt[loose.at], endCp: cpAt[loose.at + q.length - 1] + 1 };
}

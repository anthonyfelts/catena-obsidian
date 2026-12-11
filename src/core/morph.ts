/** Robinson morphology codes -> English. Unknown parts are kept verbatim; the code is never dropped. */

const CASE: Record<string, string> = { N: "nominative", V: "vocative", G: "genitive", D: "dative", A: "accusative" };
const NUM: Record<string, string> = { S: "singular", P: "plural" };
const GEN: Record<string, string> = { M: "masculine", F: "feminine", N: "neuter" };
const POS: Record<string, string> = {
  N: "Noun", A: "Adjective", T: "Article", V: "Verb", P: "Personal pronoun", R: "Relative pronoun",
  C: "Reciprocal pronoun", D: "Demonstrative pronoun", K: "Correlative pronoun", I: "Interrogative pronoun",
  X: "Indefinite pronoun", Q: "Correlative or interrogative pronoun", F: "Reflexive pronoun", S: "Possessive pronoun",
};
const INDECL: Record<string, string> = {
  CONJ: "Conjunction", PREP: "Preposition", ADV: "Adverb", PRT: "Particle", COND: "Conditional",
  INJ: "Interjection", HEB: "Hebrew word", ARAM: "Aramaic word",
};
const TENSE: Record<string, string> = { P: "present", I: "imperfect", F: "future", A: "aorist", R: "perfect", L: "pluperfect" };
const VOICE: Record<string, string> = { A: "active", M: "middle", P: "passive", E: "middle or passive", D: "middle deponent", O: "passive deponent", N: "middle or passive deponent", Q: "impersonal active", X: "no voice" };
const MOOD: Record<string, string> = { I: "indicative", S: "subjunctive", O: "optative", M: "imperative", N: "infinitive", P: "participle" };
const PRT_SUFFIX: Record<string, string> = { N: "negative", I: "interrogative", C: "conditional" };
const NAME_SUFFIX: Record<string, string> = { P: "(proper name)", L: "(place)", T: "(title)" };
const ORD = ["", "1st", "2nd", "3rd"];

function cng(s: string): string | null {
  const m = /^([NVGDA])([SP])([MFN])?$/.exec(s);
  return m ? [CASE[m[1]], NUM[m[2]], m[3] ? GEN[m[3]] : ""].filter(Boolean).join(" ") : null;
}

function tvm(s: string): string | null {
  const m = /^(2?)([PIFARL])([AMPEDONQX])([ISOMNP])$/.exec(s);
  if (!m) return null;
  return [(m[1] ? "2nd " : "") + TENSE[m[2]], VOICE[m[3]], MOOD[m[4]]].join(" ");
}

function person(s: string): string | null {
  const m = /^([123])([SP])$/.exec(s);
  return m ? `${ORD[+m[1]]} person ${NUM[m[2]]}` : null;
}

export function expandMorph(code: string): string {
  const parts = code.split("-");
  const head = parts[0];
  const rest = parts.slice(1);
  const out: string[] = [];
  let tail = "";
  let unknown = false;
  const suffix = (r: string[]) => {
    // proper-noun marker at the end, only after at least one other part
    const last = r[r.length - 1];
    if (r.length && NAME_SUFFIX[last] && head in POS) { tail = " " + NAME_SUFFIX[last]; return r.slice(0, -1); }
    return r;
  };

  if (head in INDECL) {
    out.push(INDECL[head]);
    for (const r of rest) out.push(head === "PRT" && PRT_SUFFIX[r] ? PRT_SUFFIX[r] : r);
    return out.join(", ");
  }
  if (!(head in POS)) return code;
  out.push(POS[head]);
  const r = suffix(rest);

  if (head === "V") {
    const t = r[0] ? tvm(r[0]) : null;
    if (t === null) return `${[...out, ...r].join(", ")}${tail} (${code})`;
    out.push(t);
    const isPart = r[0].endsWith("P");
    for (const x of r.slice(1)) { const d = isPart ? cng(x) : person(x); if (d === null) unknown = true; out.push(d ?? x); }
  } else {
    for (const x of r) {
      const pm = /^([123])([NVGDA][SP][MFN]?)$/.exec(x);
      const decoded = pm && cng(pm[2]) ? `${ORD[+pm[1]]} person ${cng(pm[2])}` : cng(x);
      if (decoded === null) unknown = true;
      out.push(decoded ?? x);
    }
  }
  return out.join(", ") + tail + (unknown ? ` (${code})` : "");
}

import { describe, it, expect } from "vitest";
import { expandMorph } from "../src/core/morph";

describe("expandMorph", () => {
  it.each([
    ["N-NSF", "Noun, nominative singular feminine"],
    ["A-NPM", "Adjective, nominative plural masculine"],
    ["V-PAI-3S", "Verb, present active indicative, 3rd person singular"],
    ["V-AAP-NSM", "Verb, aorist active participle, nominative singular masculine"],
    ["T-NSM", "Article, nominative singular masculine"],
    ["CONJ", "Conjunction"],
    ["PREP", "Preposition"],
    ["ADV", "Adverb"],
    ["PRT-N", "Particle, negative"],
    ["P-1NS", "Personal pronoun, 1st person nominative singular"],
    ["N-GSM-P", "Noun, genitive singular masculine (proper name)"],
    ["N-ASF-L", "Noun, accusative singular feminine (place)"],
    ["N-NSM-T", "Noun, nominative singular masculine (title)"],
  ])("%s", (code, out) => expect(expandMorph(code)).toBe(out));
  it("keeps unknown codes verbatim", () => {
    expect(expandMorph("X-YYY")).toContain("X-YYY");
  });
});

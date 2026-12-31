import { describe, expect, it } from "vitest";
import { bdagRefs } from "../src/core/bdagRefs";

// invented text in BDAG's style
const refs = (text: string, exists = (_b: string, c: number, v: number) => c < 151 && v < 177) =>
  bdagRefs(text, exists).map((r) => `${text.slice(r.start, r.end)} > ${r.key}`);

describe("bdagRefs", () => {
  it("reads BDAG's abbreviations, lists and ranges", () => {
    expect(refs("Mt 3:17; 1 Cor 7:40. 1J 1:7, 9; Rv 5:1–3; Ac 10:32f, 40 al.; J 1:13ab")).toEqual([
      "Mt 3:17 > Matthew 3:17", "1 Cor 7:40 > 1 Corinthians 7:40", "1J 1:7 > 1 John 1:7", "9 > 1 John 1:9", "Rv 5:1–3 > Revelation 5:1",
      "Ac 10:32f > Acts 10:32", "40 > Acts 10:40", "J 1:13ab > John 1:13"]);
  });
  it("carries the book over other words, but not out of brackets", () => {
    expect(refs("Mk 9:7, cp. 12:6 (Lk 3:22; 9:35 v.l.) of Christ 13:1")).toEqual([
      "Mk 9:7 > Mark 9:7", "12:6 > Mark 12:6", "Lk 3:22 > Luke 3:22", "9:35 > Luke 9:35", "13:1 > Mark 13:1"]);
    expect(refs("in Mt (Gen 2:4) also 3:2")).toEqual(["Gen 2:4 > Genesis 2:4", "3:2 > Matthew 3:2"]);
  });
  it("reads vs. as a verse of the chapter just mentioned", () => {
    expect(refs("1 Cor 4:17, τέκνα vs. 14; Ro 16:5; cp. vss. 8f, 12 (1 Cl 5:7; vs. 3)")).toEqual([
      "1 Cor 4:17 > 1 Corinthians 4:17", "14 > 1 Corinthians 4:14", "Ro 16:5 > Romans 16:5", "8f > Romans 16:8", "12 > Romans 16:12"]);
    expect(refs("Mt; vs. 3")).toEqual([]);
  });
  it("reads the last verse of a list before a bracket", () => {
    expect(refs("3J 2, 5, 11 (cp. Tob 10:13)")).toEqual(["3J 2 > 3 John 1:2", "5 > 3 John 1:5", "11 > 3 John 1:11"]);
  });
  it("reads one-chapter books", () => {
    expect(refs("Jd 3, 7; Phlm 12; 2J 5")).toEqual(["Jd 3 > Jude 1:3", "7 > Jude 1:7", "Phlm 12 > Philemon 1:12", "2J 5 > 2 John 1:5"]);
  });
  it("leaves other works alone, and what follows them", () => {
    for (const t of ["1 Cl 5:7; 6:1", "B 12:4, 5", "TestJob 5:1", "IEph 1:1; 2:2", "Pol. Phil 3:2", "ParJer 7:24", "Sir 37:2", "Papias (2:16)", "Jos., Ant. 9, 4", "Pollux 3, 19", "J. Smith 5:3"]) {
      expect(refs(`Mt 1:1. ${t}`)).toEqual(["Mt 1:1 > Matthew 1:1"]);
    }
  });
  it("leaves alone the numbers of another work named earlier in the sentence", () => {
    for (const t of ["2 Cl tells of it 5:2", "in Dg: a word 4:6, 7", "B also has it 9:4", "IEph ins; 8:1"]) expect(refs(`Mk 1:1. ${t}`)).toEqual(["Mk 1:1 > Mark 1:1"]);
    expect(refs("Lk 2:42 D; 22:1")).toEqual(["Lk 2:42 > Luke 2:42", "22:1 > Luke 22:1"]); // D is a manuscript here
  });
  it("does not take the number of the next book for a verse", () => {
    expect(refs("Lk 1:3, 2 Cor 4:5")).toEqual(["Lk 1:3 > Luke 1:3", "2 Cor 4:5 > 2 Corinthians 4:5"]);
  });
  it("leaves Old Testament chapters alone that are numbered differently in English", () => {
    expect(refs("Ps 21:2; 22:1; Ps 1:3; Jer 31:6; Jer 1:5; Is 9:1; Is 40:3; 1 Km 1:3; 4 Km 5:1")).toEqual([
      "Ps 1:3 > Psalms 1:3", "Jer 1:5 > Jeremiah 1:5", "Is 40:3 > Isaiah 40:3", "1 Km 1:3 > 1 Samuel 1:3", "4 Km 5:1 > 2 Kings 5:1"]);
  });
  it("links only verses the Bible has", () => {
    expect(refs("Mt 3:17; Mk 99:1", (b) => b === "Matthew")).toEqual(["Mt 3:17 > Matthew 3:17"]);
  });
});

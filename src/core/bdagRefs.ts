/** Finds Bible references in BDAG's plain text. BDAG's style is regular: fixed abbreviations, `chapter:verse`,
 * and a reference without a book belongs to the last book named outside or inside the same brackets. */
import { verseKey } from "./verses";

export type BdagRef = { start: number; end: number; key: string };

const ABBR: Record<string, string> = Object.fromEntries((
  "Gen=Genesis Ex=Exodus Lev=Leviticus Num=Numbers Dt=Deuteronomy Josh=Joshua Judg=Judges Ruth=Ruth 1Km=1_Samuel 2Km=2_Samuel " +
  "3Km=1_Kings 4Km=2_Kings 1Ch=1_Chronicles 2Ch=2_Chronicles Esth=Esther Job=Job Ps=Psalms Pr=Proverbs Eccl=Ecclesiastes " +
  "SSol=Song_of_Songs Is=Isaiah Jer=Jeremiah La=Lamentations Ezk=Ezekiel Da=Daniel Hos=Hosea Jo=Joel Am=Amos Ob=Obadiah Jon=Jonah " +
  "Mi=Micah Na=Nahum Hab=Habakkuk Zeph=Zephaniah Hg=Haggai Zech=Zechariah Mal=Malachi " +
  "Mt=Matthew Mk=Mark Lk=Luke J=John Ac=Acts Ro=Romans 1Cor=1_Corinthians 2Cor=2_Corinthians Gal=Galatians Eph=Ephesians " +
  "Phil=Philippians Col=Colossians 1Th=1_Thessalonians 2Th=2_Thessalonians 1Ti=1_Timothy 2Ti=2_Timothy Tit=Titus Phlm=Philemon " +
  "Hb=Hebrews Js=James 1Pt=1_Peter 2Pt=2_Peter 1J=1_John 2J=2_John 3J=3_John Jd=Jude Rv=Revelation"
).split(" ").map((p) => { const [a, b] = p.split("="); return [a, b.replace(/_/g, " ")]; }));

const ONE_CHAPTER = new Set(["Obadiah", "Philemon", "2 John", "3 John", "Jude"]);

/** Chapters whose verse numbers differ between BDAG's Greek (or Hebrew) Old Testament and English Bibles. */
const RENUMBERED: Record<string, number[]> = {
  Genesis: [31, 32], Exodus: [7, 8, 20, 21, 22, 35, 36, 37, 38, 39, 40], Leviticus: [5, 6], Numbers: [1, 10, 12, 13, 16, 17, 26, 29, 30],
  Deuteronomy: [5, 12, 13, 22, 23, 28, 29], Joshua: [8, 9, 19, 21], "1 Samuel": [17, 18, 20, 21, 23, 24], "2 Samuel": [18, 19],
  "1 Kings": [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 16, 18, 20, 21, 22], "2 Kings": [11, 12], "1 Chronicles": [5, 6, 12], "2 Chronicles": [1, 2, 13, 14],
  Job: [39, 40, 41], Proverbs: [15, 16, 18, 20, 24, 25, 26, 27, 28, 29, 30, 31], Ecclesiastes: [4, 5, 6, 7], "Song of Songs": [6, 7], Isaiah: [8, 9, 63, 64],
  Ezekiel: [7, 20, 21], Daniel: [3, 4, 5, 6], Hosea: [1, 2, 11, 12, 13, 14], Joel: [2, 3], Jonah: [1, 2], Micah: [4, 5], Nahum: [1, 2],
  Zechariah: [1, 2], Malachi: [3, 4],
};
function sameNumbers(book: string, chapter: number): boolean {
  if (book === "Psalms") return chapter <= 2 || chapter >= 148; // others are counted differently, or count their title
  if (book === "Jeremiah") return chapter < 8 || (chapter > 9 && chapter < 25);
  return !RENUMBERED[book]?.includes(chapter);
}

/** Words that stand before a reference without being its source. */
const WORDS = new Set(["Cp", "In", "On", "For", "See", "Of", "So", "And", "The", "Perh", "Likew", "Pass", "Abs", "Act", "Mid", "Pl", "Sg", "Also",
  "God", "Christ", "Jesus", "Lord", "Son", "Father", "Spirit", "Paraclete", "Messiah", "Christians", "Jerusalem", "Ephesus", "Judea", "Galilee",
  "Pharisees", "Passover", "David", "Moses", "Way", "Egypt", "LXX"]);

const SPACE = "[\\s\\u00a0]";
/** Opening and closing brackets; a name before a number; chapter:verse; a name alone. */
const TOKEN = new RegExp(
  "([([])|([)\\]])" +
  `|(?<![\\p{L}\\d])((?:[1-4]${SPACE}?)?\\p{Lu}[\\p{L}]*)(\\.?),?${SPACE}+(?=\\d)` +
  "|(?<![\\p{L}\\d.:,])(\\d{1,3}):(\\d{1,3})[a-e]{0,3}(?:ff?|[-–](\\d{1,3})(?::(\\d{1,3}))?[a-e]?)?(?![\\p{L}\\d]|:\\d)" +
  // "vs. 14": a verse of the chapter just mentioned
  `|(?<![\\p{L}\\d])(vss?\\.${SPACE}*)(?=\\d)` +
  // a book or another early work named without a number: "in Mt also 3:2". Not D: mostly the manuscript, "Lk 2:42 D; 22:1"
  `|(?<![\\p{L}\\d])(Mt|Mk|Lk|J|Ac|Ro|Hb|Rv|Papias|[12]${SPACE}?Cl|Dg|B|I(?:Eph|Ro|Mg|Tr|Phld|Sm|Pol))(?![\\p{L}\\d.’'])`,
  "gu");
const VERSE = "(\\d{1,3})(?:ff?|[a-e]{1,3}|[-–]\\d{1,3}[a-e]?)?";
const MORE = new RegExp(`,${SPACE}*${VERSE}(?=${SPACE}*(?:[;,.()[\\]—=]|$|al\\.|v\\.l\\.|and${SPACE}\\d))(?!${SPACE}*[,.]\\d)(?![:.]\\d)`, "uy");
const ALONE = new RegExp(`${VERSE}(?![\\d:]|${SPACE}*\\p{L})`, "uy");

type Source = { book: string | null; chapter: number };

export function bdagRefs(text: string, exists: (book: string, chapter: number, verse: number) => boolean): BdagRef[] {
  const out: BdagRef[] = [];
  let now: Source = { book: null, chapter: 0 };
  const outer: Source[] = [];
  const add = (start: number, end: number, verse: number) => {
    const { book, chapter } = now;
    if (book && sameNumbers(book, chapter) && exists(book, chapter, verse)) out.push({ start, end, key: verseKey(book, chapter, verse) });
  };
  /** Further verses of the same chapter: "11:6, 33". */
  const more = (from: number): number => {
    let at = from;
    for (;;) {
      MORE.lastIndex = at;
      const m = MORE.exec(text);
      if (!m) return at;
      const start = at + m[0].length - m[0].replace(/^,\s*/u, "").length;
      add(start, at + m[0].length, Number(m[1]));
      at += m[0].length;
    }
  };
  let nameStart = -1; // the last book name, which belongs to a reference right after it
  let nameEnd = -1;
  TOKEN.lastIndex = 0;
  for (let m = TOKEN.exec(text); m; m = TOKEN.exec(text)) {
    const end = m.index + m[0].length;
    if (m[1]) outer.push({ ...now });
    else if (m[2]) now = outer.pop() ?? now;
    else if (m[3]) {
      const name = m[3].replace(/\s/gu, "");
      if (WORDS.has(name)) continue;
      const before = text.slice(Math.max(0, m.index - 12), m.index);
      // "Pol. Phil 3:2" and "I Eph 4:1" are letters by Polycarp and Ignatius
      const other = /(?:^|[^\p{L}])(?:I|Ign|Pol|Ps|Test|Apc|Ep|Cor)[.-]?\s$/u.test(before);
      const book = !other && Object.prototype.hasOwnProperty.call(ABBR, name) && (name !== "J" || !m[4]) ? ABBR[name] : null;
      now = { book, chapter: 0 };
      nameStart = m.index;
      nameEnd = end;
      if (book && ONE_CHAPTER.has(book)) {
        ALONE.lastIndex = end;
        const v = ALONE.exec(text);
        if (v) {
          now.chapter = 1;
          add(m.index, end + v[0].length, Number(v[1]));
          TOKEN.lastIndex = more(end + v[0].length);
        }
      }
    } else if (m[9]) {
      ALONE.lastIndex = end;
      const v = now.chapter ? ALONE.exec(text) : null;
      if (v) {
        add(end, end + v[0].length, Number(v[1]));
        TOKEN.lastIndex = more(end + v[0].length);
      }
    } else if (m[10]) now = { book: ABBR[m[10]] ?? null, chapter: 0 };
    else {
      now = { ...now, chapter: Number(m[5]) };
      add(nameEnd === m.index ? nameStart : m.index, end, Number(m[6]));
      if (m[8]) now.chapter = Number(m[7]);
      TOKEN.lastIndex = more(end);
    }
  }
  return out;
}

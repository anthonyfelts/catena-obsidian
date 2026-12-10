import { noteName, BOOKS } from "./canon";
import { FM_RE, KINDLE_RE, NOTES_RE } from "./noteStructure";
import { parseFrontmatter } from "./store";
import type { Location } from "./types";

export type HLocation = Location & { cfi?: string };
export type Highlight = {
  id: string;
  bookId: string;
  bookTitle: string;
  translation?: string;
  start: HLocation;
  end: HLocation;
  quote: string;
  prefix: string;
  suffix: string;
  color: string;
  origin: "obsidian" | "koreader";
  created: string;
  /** Verse keys, "<Book> C:V" with canonical book names. */
  verses: string[];
  /** `color`: the raw KOReader colour at the last import ("" when KOReader had none); absent on notes imported before it was recorded. */
  koreader?: { datetime: string; pos0: string; pos1: string; color?: string };
  status: "ok" | "orphaned" | "deleted_on_kindle";
  kindleNote?: string;
};

// ---- ids -------------------------------------------------------------------

const p2 = (n: number) => String(n).padStart(2, "0");

/** `hl-<yyyyMMdd-HHmmss>-<4 base36>` in local time. */
export function newObsidianId(now: Date, rand: () => number): string {
  const d = `${now.getFullYear()}${p2(now.getMonth() + 1)}${p2(now.getDate())}`;
  const t = `${p2(now.getHours())}${p2(now.getMinutes())}${p2(now.getSeconds())}`;
  const n = Math.min(36 ** 4 - 1, Math.max(0, Math.floor(rand() * 36 ** 4)));
  return `hl-${d}-${t}-${n.toString(36).padStart(4, "0")}`;
}

/** `kr-<first 12 hex of sha256(bookId|datetime|pos0)>`. */
export async function koreaderId(bookId: string, datetime: string, pos0: string): Promise<string> {
  const data = new TextEncoder().encode(`${bookId}|${datetime}|${pos0}`);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  const hex = Array.from(digest.slice(0, 6), (b) => b.toString(16).padStart(2, "0")).join("");
  return `kr-${hex}`;
}

/** The id a Kindle import gives this highlight, whatever its note is called now; null if it is not from the Kindle. */
export async function kindleIdOf(h: Highlight): Promise<string | null> {
  return h.origin === "koreader" && h.koreader ? koreaderId(h.bookId, h.koreader.datetime, h.koreader.pos0) : null;
}

export function notePath(h: Pick<Highlight, "id">, bookShortTitle: string): string {
  // eslint-disable-next-line no-control-regex
  let t = bookShortTitle.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-").trim().replace(/[. ]+$/, "");
  if (t === "") t = "Untitled";
  return `Highlights/${t}/${h.id}.md`;
}

/** Short title used for the note folder and the `book` wikilink: the book note's name, or the translation label. */
export function shortTitleOf(info: { kind: string; title: string; notePath: string }): string {
  if (info.kind === "bible" || !info.notePath) return info.title;
  return (info.notePath.split("/").pop() ?? info.title).replace(/\.md$/, "");
}

// ---- frontmatter -----------------------------------------------------------

/** JSON-style double-quoted YAML scalar (also escapes YAML-only line separators). */
function q(s: string): string {
  return JSON.stringify(s).replace(/[\u0085\u2028\u2029]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
}

function renderLoc(key: string, l: HLocation): string[] {
  const out = [`${key}:`, `  spine: ${l.spine}`, `  href: ${q(l.href)}`, `  path: ${q(l.path)}`, `  text: ${l.text}`, `  offset: ${l.offset}`];
  if (l.cfi) out.push(`  cfi: ${q(l.cfi)}`);
  return out;
}

const VERSE_KEY = /^(.+) (\d+):(\d+)$/;

function verseLink(key: string): string {
  const m = VERSE_KEY.exec(key);
  if (!m) throw new Error(`bad verse key: ${key}`);
  return `[[${noteName(m[1], Number(m[2]))}#^v${m[3]}]]`;
}

let nameToBook: Map<string, string> | null = null;
function verseKeyFromLink(link: string): string | null {
  const m = /^\[\[([^\]#|]+)#\^v(\d+)(?:\|[^\]]*)?\]\]$/.exec(link.trim());
  if (!m) return null;
  const cm = /^(.+) (\d+)$/.exec(m[1].trim());
  if (!cm) return null;
  if (!nameToBook) {
    nameToBook = new Map();
    for (const b of BOOKS) nameToBook.set(noteName(b, 1).replace(/ 1$/, ""), b);
  }
  const book = nameToBook.get(cm[1]);
  return book ? `${book} ${Number(cm[2])}:${Number(m[2])}` : null;
}

function renderKoreader(k: NonNullable<Highlight["koreader"]>): string[] {
  const out = ["koreader:", `  datetime: ${q(k.datetime)}`, `  pos0: ${q(k.pos0)}`, `  pos1: ${q(k.pos1)}`];
  if (k.color !== undefined) out.push(`  color: ${q(k.color)}`);
  return out;
}

function renderFrontmatter(h: Highlight): string {
  const lines = [
    "---",
    "type: highlight",
    `book: ${q(`[[${h.bookTitle}]]`)}`,
    `book_id: ${q(h.bookId)}`,
    h.translation ? `translation: ${q(h.translation)}` : "translation:",
    ...renderLoc("start", h.start),
    ...renderLoc("end", h.end),
    `quote: ${q(h.quote)}`,
    `prefix: ${q(h.prefix)}`,
    `suffix: ${q(h.suffix)}`,
    `color: ${q(h.color)}`,
    `origin: ${h.origin}`,
    `created: ${q(h.created)}`,
  ];
  if (h.verses.length) lines.push("verses:", ...h.verses.map((v) => `  - ${q(verseLink(v))}`));
  else lines.push("verses: []");
  if (h.koreader) lines.push(...renderKoreader(h.koreader));
  lines.push(`status: ${h.status}`, "---");
  return lines.join("\n");
}

/**
 * Full note text. `sourceLink` is the complete markdown link for the attribution line,
 * e.g. `[Beale NIGTC, 1:1–20 Prologue](obsidian://catena?...)`.
 */
export function renderNote(h: Highlight, sourceLink: string): string {
  const quote = h.quote.split(/\r?\n/).map((l) => (l === "" ? ">" : `> ${l}`)).join("\n");
  const kindle = h.kindleNote ? `${h.kindleNote}\n` : "";
  return `${renderFrontmatter(h)}\n${quote}\n> — ${sourceLink}\n\n## Kindle note\n${kindle}\n## Notes\n`;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : typeof v === "number" ? String(v) : undefined);

function loc(v: unknown): HLocation | null {
  if (!isObj(v)) return null;
  const { spine, offset, text } = v;
  if (typeof spine !== "number" || typeof offset !== "number" || typeof v.href !== "string" || typeof v.path !== "string") return null;
  const out: HLocation = { spine, href: v.href, path: v.path, text: typeof text === "number" ? text : 1, offset };
  if (typeof v.cfi === "string" && v.cfi) out.cfi = v.cfi;
  return out;
}

/**
 * Build a Highlight from parsed frontmatter (Obsidian's metadataCache object).
 * The id is the note's file name (not stored in frontmatter): pass it as `id`.
 */
export function fromFrontmatter(fm: Record<string, unknown>, id?: string): Highlight | null {
  if (fm.type !== "highlight") return null;
  const hid = id ?? str(fm.id);
  const bookId = str(fm.book_id);
  const start = loc(fm.start);
  const end = loc(fm.end);
  const quote = str(fm.quote);
  if (!hid || !bookId || !start || !end || quote === undefined) return null;
  const origin = fm.origin === "koreader" ? "koreader" : "obsidian";
  const status = fm.status === "orphaned" || fm.status === "deleted_on_kindle" ? fm.status : "ok";
  const bookLink = str(fm.book) ?? "";
  const bm = /^\[\[([^\]|]*)(?:\|[^\]]*)?\]\]$/.exec(bookLink.trim());
  const verses: string[] = [];
  const rawVerses = Array.isArray(fm.verses) ? fm.verses : [];
  for (const v of rawVerses) {
    const k = typeof v === "string" ? (VERSE_KEY.test(v) ? v : verseKeyFromLink(v)) : null;
    if (k) verses.push(k);
  }
  const h: Highlight = {
    id: hid, bookId, bookTitle: bm ? bm[1] : bookLink, translation: str(fm.translation) || undefined,
    start, end, quote, prefix: str(fm.prefix) ?? "", suffix: str(fm.suffix) ?? "",
    color: str(fm.color) ?? "yellow", origin, created: str(fm.created) ?? "", verses, status,
  };
  if (isObj(fm.koreader)) {
    const { datetime, pos0, pos1, color } = fm.koreader;
    if (typeof datetime === "string" && typeof pos0 === "string" && typeof pos1 === "string") {
      h.koreader = { datetime, pos0, pos1 };
      if (typeof color === "string") h.koreader.color = color;
      else if (color === null) h.koreader.color = "";
    }
  }
  return h;
}

// ---- Kindle section --------------------------------------------------------


/**
 * Rewrite only the `## Kindle note` section of a whole note. Everything from `## Notes` on is
 * untouched. Missing section: inserted directly before `## Notes`, else at end of file.
 * `applied: false` (body returned unchanged) only when there is no `## Notes`, no Kindle section and
 * no trailing newline; Task 11 callers report "Kindle note not written: note has no ## Notes section".
 */
export function replaceKindleSection(body: string, text: string): { text: string; applied: boolean } {
  const eol = body.includes("\r\n") ? "\r\n" : "\n";
  const fm = FM_RE.exec(body);
  const head = fm ? fm[0] : "";
  const rest = body.slice(head.length);
  // Heading-like lines in the text would end the section early: escape them (renders literally).
  const safe = text === "" ? "" : text.split(/\r?\n/).map((l) => (/^\s{0,3}#{1,6}(\s|$)/.test(l) ? "\\" + l : l)).join(eol) + eol;
  const section = `## Kindle note${eol}${safe}`;
  const k = KINDLE_RE.exec(rest);
  if (k) {
    const after = rest.slice(k.index + k[0].length);
    const next = /\r?\n## /.exec(after);
    if (!next) return { text: head + rest.slice(0, k.index) + section, applied: true };
    const tail = rest.slice(k.index + k[0].length + next.index + next[0].indexOf("\n") + 1);
    return { text: head + rest.slice(0, k.index) + section + eol + tail, applied: true };
  }
  const n = NOTES_RE.exec(rest);
  if (n) return { text: head + rest.slice(0, n.index) + section + eol + rest.slice(n.index), applied: true };
  if (rest !== "" && !rest.endsWith("\n")) return { text: body, applied: false };
  return { text: head + rest + section, applied: true };
}

// ---- owner text ------------------------------------------------------------

/**
 * Whether deleting this note would lose something written by hand: any text besides the frontmatter,
 * the opening quote and the two template headings. The Kindle note counts too, unless it is a copy
 * of one still on the Kindle.
 */
export function hasOwnerText(text: string): boolean {
  const fm = parseFrontmatter(text);
  const kindleHasIt = fm.origin === "koreader" && fm.status !== "deleted_on_kindle";
  const lines = text.slice(FM_RE.exec(text)?.[0].length ?? 0).split(/\r?\n/);
  let i = 0;
  while (i < lines.length && lines[i].startsWith(">")) i++;
  let section: "quote" | "kindle" | "notes" = "quote";
  for (; i < lines.length; i++) {
    const line = lines[i];
    if (section === "quote" && KINDLE_RE.test(line)) section = "kindle";
    else if (section !== "notes" && NOTES_RE.test(line)) section = "notes";
    else if (line.trim() !== "" && !(section === "kindle" && kindleHasIt && !line.startsWith("## "))) return true;
  }
  return false;
}

// ---- frontmatter patches ---------------------------------------------------

export type FrontmatterPatch = {
  start?: HLocation; end?: HLocation; status?: Highlight["status"]; color?: string; koreader?: Highlight["koreader"];
};

/**
 * Replace (or add) the top-level `start`, `end`, `status`, `color`, `koreader` keys of a note's frontmatter;
 * every other byte is kept. A key's block is its line plus the indented lines below it. Used
 * with `SafeWriter.updateHighlight` for re-anchoring, status and colour changes and KOReader re-imports.
 */
export function patchFrontmatter(text: string, patch: FrontmatterPatch): string {
  const m = /^---(\r?\n)([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!m) return text;
  const eol = m[1];
  const lines = m[2] === "" ? [] : m[2].split(/\r?\n/);
  const blocks: Record<string, string[]> = {};
  if (patch.start) blocks.start = renderLoc("start", patch.start);
  if (patch.end) blocks.end = renderLoc("end", patch.end);
  if (patch.status) blocks.status = [`status: ${patch.status}`];
  if (patch.color !== undefined) blocks.color = [`color: ${q(patch.color)}`];
  if (patch.koreader) blocks.koreader = renderKoreader(patch.koreader);
  const out: string[] = [];
  const done = new Set<string>();
  for (let i = 0; i < lines.length; i++) {
    const key = /^([A-Za-z0-9_-]+):/.exec(lines[i])?.[1];
    if (!key || !(key in blocks)) { out.push(lines[i]); continue; }
    while (i + 1 < lines.length && /^([ \t]|-( |$))/.test(lines[i + 1])) i++;
    if (!done.has(key)) out.push(...blocks[key]);
    done.add(key);
  }
  for (const [k, b] of Object.entries(blocks)) if (!done.has(k)) out.push(...b);
  const head = `---${eol}${out.join(eol)}${eol}---`;
  const closeLen = m[0].length - (m[0].endsWith("\n") ? (m[0].endsWith("\r\n") ? 2 : 1) : 0);
  return head + text.slice(closeLen);
}

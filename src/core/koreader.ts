/**
 * KOReader highlight import (one-way, read-only): sidecar annotations -> highlight notes.
 *
 * Pure with respect to Obsidian: the Kindle is reached through `KindleFS` (Node `fs.promises`
 * read-only calls in production, see ui/koreaderImport.ts) and the vault through VaultIO / Store /
 * SafeWriter. Nothing is ever written to the Kindle; after the import every sidecar is re-stat'ed
 * and re-hashed, and any difference is reported as an error.
 *
 * Colour map (KOReader highlight colour -> Catena colour; unknown or missing -> yellow):
 *   yellow, gray         -> yellow   (gray is KOReader's default on e-ink)
 *   orange               -> orange
 *   green, olive         -> green
 *   cyan, blue           -> blue
 *   red                  -> pink
 *   purple               -> purple
 */
import type { HighlightColor } from "../settings";
import { deepLink } from "./deeplink";
import { contentFingerprint, readEntries, spineHrefs } from "./fingerprint";
import {
  koreaderId, notePath, patchFrontmatter, renderNote, replaceKindleSection, shortTitleOf,
  type FrontmatterPatch, type Highlight, type HLocation,
} from "./highlight";
import { bibleVerseKeys, bookVerseKeys } from "./highlightVerses";
import type { HighlightIndex } from "./highlightIndex";
import { bodyOf, fromXPointer, rangeOf } from "./location";
import { parseLuaTable } from "./lua";
import { bibleSourceLabel, effectiveRefs } from "./refsindex";
import { buildSectionText, isBibleNoteAnchor, rangeQuote, sameQuote, selectorForRange } from "./sectionText";
import { HighlightNoteMoved, parseFrontmatter, type SafeWriter, type Store, type VaultIO } from "./store";
import type { BookInfo, Location, Manifest } from "./types";
import { sectionVerses } from "./verses";

// ---- sidecar -> annotations --------------------------------------------------------------------

export type KoAnnotation = {
  datetime: string;
  /** KOReader's `datetime_updated` (last edit on the Kindle), when present. */
  updated?: string;
  pos0: string;
  pos1: string;
  text: string;
  note?: string;
  color?: string;
  drawer?: string;
  chapter?: string;
  pageno?: number;
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

/** Values of a Lua table (array or integer-keyed object) in key order. */
function seq(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  if (!isObj(v)) return [];
  return Object.keys(v)
    .filter((k) => /^-?\d+(\.\d+)?$/.test(k))
    .sort((a, b) => Number(a) - Number(b))
    .map((k) => v[k]);
}

function annotation(a: unknown, pageno?: number): KoAnnotation | null {
  if (!isObj(a)) return null;
  const datetime = str(a.datetime), pos0 = str(a.pos0), pos1 = str(a.pos1), text = str(a.text);
  // bookmarks have no pos0/pos1; PDF highlights have tables there
  if (!datetime || !pos0 || !pos1 || text === undefined || !text.trim()) return null;
  const out: KoAnnotation = { datetime, pos0, pos1, text };
  const updated = str(a.datetime_updated);
  if (updated) out.updated = updated;
  const note = str(a.note);
  if (note !== undefined && note !== "") out.note = note;
  for (const k of ["color", "drawer", "chapter"] as const) {
    const s = str(a[k]);
    if (s !== undefined) out[k] = s;
  }
  const p = typeof a.pageno === "number" ? a.pageno : pageno;
  if (p !== undefined) out.pageno = p;
  return out;
}

/**
 * Highlights of a parsed sidecar: the `annotations` table (KOReader >= 2024); else the legacy
 * `highlight` table (`{[page] = {[i] = {...}}}`, notes not mapped). Bookmarks are ignored.
 */
export function annotationsFrom(sidecar: unknown): KoAnnotation[] {
  if (!isObj(sidecar)) return [];
  const out: KoAnnotation[] = [];
  if (sidecar.annotations !== undefined) {
    for (const a of seq(sidecar.annotations)) {
      const k = annotation(a);
      if (k) out.push(k);
    }
    return out;
  }
  if (isObj(sidecar.highlight) || Array.isArray(sidecar.highlight)) {
    const pages = sidecar.highlight as Record<string, unknown> | unknown[];
    const keys = Array.isArray(pages) ? pages.map((_, i) => String(i + 1)) : Object.keys(pages);
    for (const page of keys.filter((k) => /^\d+$/.test(k)).sort((a, b) => Number(a) - Number(b))) {
      const items = Array.isArray(pages) ? pages[Number(page) - 1] : pages[page];
      for (const a of seq(items)) {
        const k = annotation(a, Number(page));
        if (k) {
          delete k.note;
          out.push(k);
        }
      }
    }
  }
  return out;
}

/**
 * Entries of a sidecar that look like highlights (have `pos0`, `pos1` or `drawer`, which
 * bookmarks lack), whether or not `annotationsFrom` can map them.
 */
export function highlightEntryCount(sidecar: unknown): number {
  if (!isObj(sidecar)) return 0;
  const looks = (a: unknown) => isObj(a) && (a.pos0 !== undefined || a.pos1 !== undefined || a.drawer !== undefined);
  if (sidecar.annotations !== undefined) return seq(sidecar.annotations).filter(looks).length;
  const pages = sidecar.highlight;
  if (!isObj(pages) && !Array.isArray(pages)) return 0;
  return seq(Array.isArray(pages) ? pages : Object.values(pages)).flatMap((p) => seq(p)).filter(looks).length;
}

export const KOREADER_COLORS: Record<string, HighlightColor> = {
  yellow: "yellow", orange: "orange", gray: "yellow",
  green: "green", olive: "green",
  cyan: "blue", blue: "blue",
  red: "pink",
  purple: "purple",
};

export function mapColor(c: string | undefined): HighlightColor {
  const k = (c ?? "").trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(KOREADER_COLORS, k) ? KOREADER_COLORS[k] : "yellow";
}

/** `2026-11-16 14:02:03` -> `2026-11-16T14:02` (the `created` format of highlight notes). */
export function koCreated(datetime: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/.exec(datetime.trim());
  return m ? `${m[1]}T${m[2]}` : datetime;
}

/**
 * XPointers -> Locations (no CFI; the reader adds it). Unsupported XPointers (e.g. element
 * positions without `text()`) give a collapsed placeholder at the start of the right spine item:
 * the reader's re-anchoring then finds the highlight by its quote.
 */
export function koreaderLocations(
  a: Pick<KoAnnotation, "pos0" | "pos1">, hrefs: string[],
): { start: HLocation; end: HLocation; resolved: boolean } {
  try {
    const start = fromXPointer(a.pos0, hrefs);
    const end = fromXPointer(a.pos1, hrefs);
    return { start, end, resolved: true };
  } catch {
    const m = /^\/body\/DocFragment\[(\d+)\]/.exec(a.pos0);
    const n = m ? Number(m[1]) - 1 : 0;
    const spine = n >= 0 && n < hrefs.length ? n : 0;
    const start: HLocation = { spine, href: hrefs[spine] ?? "", path: "", text: 1, offset: 0 };
    return { start, end: { ...start }, resolved: false };
  }
}

const isPlaceholder = (h: Pick<Highlight, "start" | "end">) =>
  h.start.path === "" && h.end.path === "" && h.start.offset === 0 && h.end.offset === 0 && h.start.spine === h.end.spine;

/** The raw KOReader colour recorded in the note's `koreader` block; undefined when not recorded. */
export function lastKoreaderColor(text: string): string | undefined {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!fm) return undefined;
  const block = /^koreader:[ \t]*\r?\n((?:[ \t]+.*(?:\r?\n|$))*)/m.exec(fm[1]);
  const line = block ? /^[ \t]+color:[ \t]*(.*?)[ \t]*$/m.exec(block[1]) : null;
  if (!line) return undefined;
  const v = line[1];
  if (v === "" || v === "null" || v === "~") return "";
  if (v.startsWith('"')) { try { return JSON.parse(v) as string; } catch { return v.slice(1, -1); } }
  if (v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
  return v;
}

/**
 * The re-import transform of an existing note: frontmatter `color` (only when the Kindle colour
 * changed since the last import), `koreader`, `status`
 * (deleted_on_kindle -> ok), anchors only when unresolved (orphaned or placeholder), and the
 * `## Kindle note` section. Everything else (quote, `## Notes`, …) is kept byte for byte.
 */
export function updatedNoteText(
  old: string,
  want: { color: string; koreader: NonNullable<Highlight["koreader"]>; kindleNote: string; anchors?: { start: HLocation; end: HLocation } },
  existing?: Highlight,
): { text: string; applied: boolean } {
  const fm = parseFrontmatter(old);
  const patch: FrontmatterPatch = {};
  // the note's colour follows the Kindle only when the Kindle colour changed since the last
  // import (so a colour picked in Obsidian survives); unknown last colour (older notes): keep it
  const last = lastKoreaderColor(old);
  if (last !== undefined && last !== (want.koreader.color ?? "") && fm.color !== want.color) patch.color = want.color;
  if (fm.status === "deleted_on_kindle") patch.status = "ok";
  if (want.anchors && existing && (existing.status === "orphaned" || isPlaceholder(existing))) {
    const same = JSON.stringify([existing.start, existing.end]) === JSON.stringify([want.anchors.start, want.anchors.end]);
    if (!same) { patch.start = want.anchors.start; patch.end = want.anchors.end; }
  }
  let text = Object.keys(patch).length ? patchFrontmatter(old, patch) : old;
  text = patchFrontmatter(text, { koreader: want.koreader });
  return replaceKindleSection(text, want.kindleNote);
}

// ---- Kindle access -----------------------------------------------------------------------------

export type KindleStat = { isFile: boolean; isDirectory: boolean; size: number; mtimeMs: number };
export type KindleDirent = { name: string; isFile: boolean; isDirectory: boolean; isSymbolicLink: boolean };
/** Read-only view of the Kindle; absolute POSIX paths. */
export interface KindleFS {
  /** null when the path does not exist. */
  stat(path: string): Promise<KindleStat | null>;
  readdir(path: string): Promise<KindleDirent[]>;
  readFile(path: string): Promise<Uint8Array>;
}

export type FingerprintCache = Record<string, { size: number; mtimeMs: number; fingerprint: string }>;

export type ImportReport = {
  sidecars: number;
  matched: number;
  created: number;
  updated: number;
  deletedFlagged: number;
  /** Still on the Kindle, but their notes were deleted in Obsidian: not created again. */
  skippedDeleted: number;
  unmatched: string[];
  errors: string[];
  /** New notes whose XPointers could not be used as-is (the reader re-anchors them by quote). */
  quoteFallback: number;
  /** Non-fatal problems (duplicate highlights across sidecars, verse lookups that failed). */
  warnings: string[];
};

export type ImportDeps = {
  kindle: KindleFS;
  io: VaultIO;
  store: Store;
  writer: SafeWriter;
  index: HighlightIndex;
  /** Content fingerprints of Kindle EPUBs by path; entries are reused while size and mtime match. */
  fingerprints: FingerprintCache;
  /** Ids of Kindle highlights whose notes were deleted in Obsidian. */
  dismissed?: ReadonlySet<string>;
  /** XHTML parser (DOMParser); enables verses, prefix/suffix and the quote check for new notes. */
  parseXhtml?: (xml: string) => Document | null;
};

const SYSTEM_DIRS = new Set(["system volume information", "$recycle.bin", "lost+found"]);
const DOCUMENTS_DEPTH = 6;
const DOCSETTINGS_DEPTH = 8;
const SIDECAR = "metadata.epub.lua";

/** `central`: found in koreader/docsettings (possibly stale) rather than in the book's `.sdr`. */
type Found = { sidecar: string; book: string | null; central: boolean };

async function walk(fs: KindleFS, dir: string, depth: number, max: number, out: string[], errors: string[]): Promise<void> {
  let entries: KindleDirent[];
  try { entries = await fs.readdir(dir); } catch (e) { errors.push(`${dir}: cannot list folder (${errMsg(e)})`); return; }
  for (const e of entries) {
    if (e.isSymbolicLink || e.name.startsWith(".") || SYSTEM_DIRS.has(e.name.toLowerCase()) || !e.isDirectory) continue;
    const sub = `${dir}/${e.name}`;
    if (e.name.endsWith(".sdr")) {
      let inner: KindleDirent[] = [];
      try { inner = await fs.readdir(sub); } catch (e) { errors.push(`${sub}: cannot list folder (${errMsg(e)})`); }
      if (inner.some((f) => f.name === SIDECAR && f.isFile && !f.isSymbolicLink)) out.push(`${sub}/${SIDECAR}`);
      continue;
    }
    if (depth + 1 <= max) await walk(fs, sub, depth + 1, max, out, errors);
  }
}

async function findSidecars(fs: KindleFS, root: string, errors: string[]): Promise<Found[]> {
  const out: Found[] = [];
  const docs: string[] = [];
  if ((await fs.stat(`${root}/documents`))?.isDirectory) await walk(fs, `${root}/documents`, 0, DOCUMENTS_DEPTH, docs, errors);
  for (const s of docs) out.push({ sidecar: s, book: s.slice(0, -(SIDECAR.length + 1)).replace(/\.sdr$/, ".epub"), central: false });
  const central = `${root}/koreader/docsettings`;
  if ((await fs.stat(central))?.isDirectory) {
    const cs: string[] = [];
    await walk(fs, central, 0, DOCSETTINGS_DEPTH, cs, errors);
    for (const s of cs) {
      // docsettings mirrors the device path: <central>/mnt/us/documents/…/Title.sdr -> <root>/documents/…/Title.epub
      const device = s.slice(central.length, -(SIDECAR.length + 1)).replace(/\.sdr$/, ".epub");
      out.push({ sidecar: s, book: device.startsWith("/mnt/us/") ? root + device.slice("/mnt/us".length) : null, central: true });
    }
  }
  return out;
}

/** stat of a regular file that is not a symlink (checked through its parent's directory listing). */
async function plainFileStat(fs: KindleFS, path: string): Promise<KindleStat | null> {
  const i = path.lastIndexOf("/");
  try {
    const entry = (await fs.readdir(path.slice(0, i))).find((e) => e.name === path.slice(i + 1));
    if (!entry || entry.isSymbolicLink || !entry.isFile) return null;
    const st = await fs.stat(path);
    return st?.isFile ? st : null;
  } catch {
    return null;
  }
}

async function sha256Hex(b: Uint8Array): Promise<string> {
  const copy = new Uint8Array(b.byteLength);
  copy.set(b);
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", copy));
  return Array.from(d, (x) => x.toString(16).padStart(2, "0")).join("");
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const linkLabel = (s: string) => s.replace(/[[\]]/g, (c) => (c === "[" ? "(" : ")")).replace(/\s+/g, " ").trim();

// ---- import ------------------------------------------------------------------------------------

type Candidate = { a: KoAnnotation; name: string; central: boolean; seen: number; id: string };

/** Newest `datetime_updated` (else `datetime`); then a book's `.sdr` over docsettings; then first seen. */
function pickCandidate(group: Candidate[]): Candidate {
  const stamp = (c: Candidate) => c.a.updated ?? c.a.datetime;
  return group.reduce((best, c) => {
    if (stamp(c) !== stamp(best)) return stamp(c) > stamp(best) ? c : best;
    if (c.central !== best.central) return c.central ? best : c;
    return c.seen < best.seen ? c : best;
  });
}

type BookCtx = {
  info: BookInfo;
  shortTitle: string;
  hrefs: string[];
  bytes: ArrayBuffer;
  docs: Map<number, Document | null>;
};

export async function runKoreaderImport(deps: ImportDeps, kindleRoot: string): Promise<ImportReport> {
  const { kindle, io, store, writer, index } = deps;
  const root = kindleRoot.replace(/\/+$/, "") || "/";
  const report: ImportReport = { sidecars: 0, matched: 0, created: 0, updated: 0, deletedFlagged: 0, skippedDeleted: 0, unmatched: [], errors: [], quoteFallback: 0, warnings: [] };
  const rel = (p: string) => (p.startsWith(root + "/") ? p.slice(root.length + 1) : p);

  const rootStat = await kindle.stat(root).catch(() => null);
  const hasDocs = rootStat?.isDirectory && ((await kindle.stat(`${root}/documents`).catch(() => null))?.isDirectory ||
    (await kindle.stat(`${root}/koreader/docsettings`).catch(() => null))?.isDirectory);
  if (!hasDocs) {
    report.errors.push(`Kindle not found at ${kindleRoot}`);
    return report;
  }

  const found = await findSidecars(kindle, root, report.errors);
  report.sidecars = found.length;
  if (!found.length) return report;

  // vault books by content fingerprint
  const byFingerprint = new Map<string, BookInfo>();
  for (const b of await store.books()) {
    const dir = b.kind === "bible" ? "_system/bibles" : "_system/books";
    try {
      const m = JSON.parse(await io.read(`${dir}/${b.bookId}/manifest.json`)) as Partial<Manifest>;
      if (m.content_fingerprint) byFingerprint.set(m.content_fingerprint, b);
    } catch { /* a book without a manifest cannot be matched */ }
  }

  const records: { path: string; size: number; mtimeMs: number; sha?: string }[] = [];
  const books = new Map<string, BookCtx | null>();
  const present = new Map<string, Set<string>>();
  const noFlag = new Set<string>();

  const bookCtx = async (info: BookInfo): Promise<BookCtx | null> => {
    if (books.has(info.bookId)) return books.get(info.bookId)!;
    let ctx: BookCtx | null = null;
    try {
      const bytes = await io.readBinary(info.epubPath);
      ctx = { info, shortTitle: shortTitleOf(info), hrefs: spineHrefs(bytes), bytes, docs: new Map() };
    } catch (e) {
      report.errors.push(`${info.epubPath}: cannot read the vault copy (${errMsg(e)})`);
    }
    books.set(info.bookId, ctx);
    return ctx;
  };

  const candidates = new Map<string, { ctx: BookCtx; items: Candidate[] }>();
  let seen = 0;
  for (const { sidecar, book, central } of found) {
    const name = rel(sidecar);
    let bytes: Uint8Array;
    try {
      const st = await kindle.stat(sidecar);
      if (!st?.isFile) throw new Error("not a file");
      bytes = await kindle.readFile(sidecar);
      records.push({ path: sidecar, size: st.size, mtimeMs: st.mtimeMs, sha: await sha256Hex(bytes) });
    } catch (e) {
      report.errors.push(`${name}: cannot read (${errMsg(e)})`);
      continue;
    }

    // the book next to it -> fingerprint -> vault book
    const bookStat = book ? await plainFileStat(kindle, book) : null;
    if (!book || !bookStat?.isFile) {
      const label = `${book ? rel(book) : name} (book file not found)`;
      if (!report.unmatched.includes(label)) report.unmatched.push(label);
      continue;
    }
    records.push({ path: book, size: bookStat.size, mtimeMs: bookStat.mtimeMs });
    let fp = deps.fingerprints[book];
    if (!fp || fp.size !== bookStat.size || fp.mtimeMs !== bookStat.mtimeMs) {
      try {
        const epub = await kindle.readFile(book);
        fp = { size: bookStat.size, mtimeMs: bookStat.mtimeMs, fingerprint: await contentFingerprint(epub) };
        deps.fingerprints[book] = fp;
      } catch (e) {
        report.errors.push(`${rel(book)}: cannot fingerprint (${errMsg(e)})`);
        continue;
      }
    }
    const info = byFingerprint.get(fp.fingerprint);
    if (!info) {
      if (!report.unmatched.includes(rel(book))) report.unmatched.push(rel(book));
      continue;
    }
    report.matched++;
    const ids = present.get(info.bookId) ?? new Set<string>();
    present.set(info.bookId, ids);

    let anns: KoAnnotation[];
    let parsed: unknown;
    try {
      parsed = parseLuaTable(new TextDecoder("utf-8").decode(bytes));
      anns = annotationsFrom(parsed);
    } catch (e) {
      report.errors.push(`${name}: ${errMsg(e)}`);
      noFlag.add(info.bookId);
      continue;
    }
    if (!anns.length) {
      const raw = highlightEntryCount(parsed);
      if (raw > 0) {
        noFlag.add(info.bookId);
        report.errors.push(`${name}: none of its ${raw} highlight entries could be read (unknown format?); highlights of this book were not marked deleted_on_kindle`);
      }
    }
    const ctx = await bookCtx(info);
    if (!ctx) { noFlag.add(info.bookId); continue; }
    let list = candidates.get(info.bookId);
    if (!list) candidates.set(info.bookId, (list = { ctx, items: [] }));
    for (const a of anns) list.items.push({ a, name, central, seen: seen++, id: await koreaderId(info.bookId, a.datetime, a.pos0) });
  }

  // one annotation per identity and book: newest edit, then the book's .sdr over docsettings, then first seen
  for (const [bookId, { ctx, items }] of candidates) {
    const ids = present.get(bookId)!;
    const byId = new Map<string, Candidate[]>();
    for (const c of items) {
      const g = byId.get(c.id);
      if (g) g.push(c); else byId.set(c.id, [c]);
    }
    for (const [id, group] of byId) {
      ids.add(id);
      const best = pickCandidate(group);
      if (group.length > 1) {
        const differ = group.some((c) => JSON.stringify(c.a) !== JSON.stringify(best.a));
        if (differ) {
          report.warnings.push(`highlight ${best.a.datetime} appears in ${group.length} sidecars (${[...new Set(group.map((c) => c.name))].join(", ")}) with different content; using ${best.name}`);
        }
      }
      try {
        await upsert(deps, ctx, best.a, id, report);
      } catch (e) {
        // a moved note is the owner's choice, not a failed import: report it, keep flagging the book
        if (e instanceof HighlightNoteMoved) { report.errors.push(e.message); continue; }
        noFlag.add(bookId);
        report.errors.push(`${best.name}: highlight ${best.a.datetime}: ${errMsg(e)}`);
      }
    }
  }

  // highlights imported earlier for a matched book but gone from its sidecars
  for (const [bookId, ids] of present) {
    if (noFlag.has(bookId)) continue;
    for (const { path, h } of index.forBook(bookId)) {
      if (h.origin !== "koreader" || h.status === "deleted_on_kindle" || ids.has(h.id)) continue;
      try {
        await writer.updateHighlight(path, (t) => patchFrontmatter(t, { status: "deleted_on_kindle" }));
        report.deletedFlagged++;
      } catch (e) {
        report.errors.push(e instanceof HighlightNoteMoved ? e.message : `${path}: cannot flag deleted_on_kindle (${errMsg(e)})`);
      }
    }
  }

  // read-only proof: nothing on the Kindle changed while we read it
  for (const r of records) {
    let same = false;
    try {
      const st = await kindle.stat(r.path);
      same = !!st && st.size === r.size && st.mtimeMs === r.mtimeMs;
      if (same && r.sha) same = (await sha256Hex(await kindle.readFile(r.path))) === r.sha;
    } catch { same = false; }
    if (!same) report.errors.push(`Kindle file changed during import: ${rel(r.path)}`);
  }
  return report;
}

async function upsert(deps: ImportDeps, ctx: BookCtx, a: KoAnnotation, id: string, report: ImportReport): Promise<void> {
  const { io, writer, index } = deps;
  const bookId = ctx.info.bookId;
  const locs = koreaderLocations(a, ctx.hrefs);
  const color = mapColor(a.color);
  const kor = { datetime: a.datetime, pos0: a.pos0, pos1: a.pos1, color: a.color ?? "" };
  const kindleNote = a.note ?? "";

  const indexed = index.forBook(bookId).find((x) => x.h.id === id);
  const defaultPath = notePath({ id }, ctx.shortTitle);
  const path = indexed?.path ?? defaultPath;

  if (indexed || (await io.exists(defaultPath))) {
    const want = { color, koreader: kor, kindleNote, anchors: locs.resolved ? { start: locs.start, end: locs.end } : undefined };
    const old = await io.read(path);
    const next = updatedNoteText(old, want, indexed?.h);
    if (!next.applied && kindleNote.trim() !== "") report.errors.push(`Kindle note not written: note has no ## Notes section (${path})`);
    if (next.text === old) return;
    await writer.updateHighlight(path, (cur) => updatedNoteText(cur, want, indexed?.h).text);
    report.updated++;
    return;
  }

  if (deps.dismissed?.has(id)) { report.skippedDeleted++; return; }

  const c = locs.resolved ? await context(deps, ctx, a, locs.start, locs.end, report) : null;
  if (!locs.resolved || (deps.parseXhtml && !c?.matches)) report.quoteFallback++;
  const bible = ctx.info.kind === "bible";
  const verses = c?.verses ?? [];
  const h: Highlight = {
    id, bookId, bookTitle: ctx.shortTitle, translation: bible ? ctx.info.title : undefined,
    start: locs.start, end: locs.end, quote: a.text, prefix: c?.prefix ?? "", suffix: c?.suffix ?? "",
    color, origin: "koreader", created: koCreated(a.datetime), verses, koreader: kor, status: "ok",
  };
  const label = bible
    ? bibleSourceLabel(ctx.shortTitle, verses)
    : (a.chapter?.trim() ? `${ctx.shortTitle}, ${a.chapter.trim()}` : ctx.shortTitle);
  const target = locs.resolved
    ? { loc: { spine: locs.start.spine, href: locs.start.href, path: locs.start.path, text: locs.start.text, offset: locs.start.offset } }
    : { href: locs.start.href };
  const link = `[${linkLabel(label)}](${deepLink(bookId, target)})`;
  const text = replaceKindleSection(renderNote(h, link), kindleNote).text;
  await writer.createNote(path, text);
  index.put(path, h);
  report.created++;
}

/** Verses, prefix/suffix and whether the XPointer range holds the annotation text (single spine item only). */
async function context(
  deps: ImportDeps, ctx: BookCtx, a: KoAnnotation, start: Location, end: Location, report: ImportReport,
): Promise<{ verses: string[]; prefix: string; suffix: string; matches: boolean } | null> {
  if (!deps.parseXhtml || start.spine !== end.spine) return null;
  let doc = ctx.docs.get(start.spine);
  if (doc === undefined) {
    try {
      const raw = readEntries(ctx.bytes, [start.href])[start.href];
      doc = raw ? deps.parseXhtml(new TextDecoder("utf-8").decode(raw)) : null;
      if (doc && doc.getElementsByTagName("parsererror").length) doc = null;
    } catch { doc = null; }
    ctx.docs.set(start.spine, doc);
  }
  const body = doc ? bodyOf(doc) : null;
  const range = doc ? rangeOf(doc, start, end) : null;
  if (!doc || !body || !range || range.collapsed) return null;
  const bible = ctx.info.kind === "bible";
  const st = buildSectionText(body, bible ? isBibleNoteAnchor : undefined);
  const matches = sameQuote(rangeQuote(st, range), a.text);
  const sel = matches ? selectorForRange(st, range) : null;
  const START_TO_START = 0;
  const at = (l: Location) => rangeOf(doc!, l, l);
  let verses: string[] = [];
  try {
    if (bible && ctx.info.translationId) {
      const map = await deps.store.versemap(ctx.info.translationId);
      const p = range.cloneRange(); p.collapse(true);
      const q = range.cloneRange(); q.collapse(false);
      const cmpTo = (point: Range) => (l: Location) => { const r = at(l); return r ? r.compareBoundaryPoints(START_TO_START, point) : 1; };
      verses = bibleVerseKeys(map, sectionVerses(map, start.spine), cmpTo(p), cmpTo(q));
    } else if (!bible) {
      const [rf, ov] = await Promise.all([
        deps.store.refs(ctx.info.bookId).catch((e) => {
          report.warnings.push(`${ctx.info.bookId}: references not available, verses not set for highlight ${a.datetime} (${errMsg(e)})`);
          return null;
        }),
        deps.store.overrides(ctx.info.bookId).catch(() => ({ overrides: [] })),
      ]);
      if (rf) {
        const refs = effectiveRefs(rf.refs, ov.overrides).filter((r) => r.start.spine <= start.spine && r.end.spine >= start.spine);
        const cmp = (x: Location, y: Location): number => {
          if (x.spine !== y.spine) return x.spine - y.spine;
          const rx = at(x), ry = at(y);
          return rx && ry ? rx.compareBoundaryPoints(START_TO_START, ry) : 0;
        };
        verses = bookVerseKeys(refs, start, end, cmp);
      }
    }
  } catch (e) {
    verses = [];
    report.warnings.push(`${ctx.info.bookId}: verses not computed for highlight ${a.datetime} (${errMsg(e)})`);
  }
  return { verses, prefix: sel?.prefix ?? "", suffix: sel?.suffix ?? "", matches };
}

import type {
  BookInfo, CitesFile, OverridesFile, RefsFile, Settings, StudyNote, StudyNotesFile,
  VerseEntry, VerseMap, XrefsFile,
} from "./types";
import type { BdagEntry, BdagIndex, GreekChapter, LemmaInfo, LexiconId } from "./greek";
import type { DictArticle, DictCite, DictIndex } from "./dictionary";
import type { SectionsFile } from "./commentary";
import { FM_RE, KINDLE_RE, NOTES_RE } from "./noteStructure";

export interface VaultIO {
  read(path: string): Promise<string>;
  readBinary(path: string): Promise<ArrayBuffer>;
  exists(path: string): Promise<boolean>;
  /** Vault-relative paths (or bare names) of the entries directly inside `dir`. */
  list(dir: string): Promise<string[]>;
  write(path: string, data: string): Promise<void>;
  rename(a: string, b: string): Promise<void>;
  remove(path: string): Promise<void>;
  /** Move a file to the system or vault trash; never deletes permanently. */
  trash(path: string): Promise<void>;
  /** Create `dir` and any missing parents; no-op if it exists. */
  mkdir(dir: string): Promise<void>;
  /** Atomic read-modify-write (Obsidian vault.process); returns the new text. */
  process(path: string, fn: (old: string) => string): Promise<string>;
}

export class ForbiddenWrite extends Error {
  constructor(path: string, why = "not on the write allow-list") {
    super(`ForbiddenWrite: ${path} (${why})`);
    this.name = "ForbiddenWrite";
  }
}

/** A highlight note the owner moved out of Highlights/: never written, reported plainly. */
export class HighlightNoteMoved extends ForbiddenWrite {
  constructor(path: string) {
    super(path, "moved outside Highlights/");
    this.name = "HighlightNoteMoved";
    this.message = `Highlight note moved outside Highlights/ — not updated: ${path}`;
  }
}

/** SafeWriter onWrite hook: only `_system/**` files are cached by the Store; highlight writes leave it alone. */
export function storeWriteHook(store: { invalidate(path?: string): void }): (path: string) => void {
  return (p) => { if (p.startsWith("_system/")) store.invalidate(p); };
}

const baseName = (p: string) => p.replace(/\/+$/, "").split("/").pop() ?? p;

/** Tiny flat `key: value` YAML frontmatter reader (quoted or bare values). */
export function parseFrontmatter(text: string): Record<string, string> {
  const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  const out: Record<string, string> = {};
  if (!m) return out;
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_-]+):\s*(.*?)\s*$/.exec(line);
    if (!kv) continue;
    let v = kv[2];
    if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
      try { v = JSON.parse(v); } catch { v = v.slice(1, -1); }
    } else if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) {
      v = v.slice(1, -1).replace(/''/g, "'");
    }
    out[kv[1]] = v;
  }
  return out;
}

export class Store {
  private cache = new Map<string, Promise<unknown>>();
  /** Bumped on every invalidation; derived caches key on it. */
  version = 0;

  constructor(private io: VaultIO) {}

  private cached<T>(path: string, load: () => Promise<T>): Promise<T> {
    let p = this.cache.get(path) as Promise<T> | undefined;
    if (!p) {
      p = load();
      this.cache.set(path, p);
      p.catch(() => this.cache.delete(path));
    }
    return p;
  }

  private json<T>(path: string): Promise<T> {
    return this.cached(path, async () => JSON.parse(await this.io.read(path)) as T);
  }

  /** Drop cached data for a changed path under `_system/` (or everything when omitted). */
  invalidate(path?: string): void {
    this.version++;
    if (path === undefined) { this.cache.clear(); return; }
    this.cache.delete(path);
    this.cache.delete("books()");
    if (/\/(studynotes|xrefs)\.json$/.test(path)) {
      this.cache.delete("studyNotes()");
      this.cache.delete("studyNoteSets()");
      this.cache.delete("xrefs()");
    }
  }

  settings(): Promise<Settings> {
    return this.json<Settings>("_system/settings.json");
  }

  async translations(): Promise<{ id: string; label: string }[]> {
    const s = await this.settings();
    const out = Object.entries(s.translations).map(([id, label]) => ({ id, label }));
    out.sort((a, b) => Number(b.id === s.default_translation) - Number(a.id === s.default_translation));
    return out;
  }

  versemap(id: string): Promise<VerseMap> {
    return this.json<VerseMap>(`_system/bibles/${id}/versemap.json`);
  }

  async verse(id: string, book: string, chapter: number, verse: number): Promise<VerseEntry | null> {
    const vm = await this.versemap(id);
    return vm.books[book]?.[String(chapter)]?.[String(verse)] ?? null;
  }

  books(): Promise<BookInfo[]> {
    return this.cached("books()", async () => {
      const out: BookInfo[] = [];
      const settings = await this.settings().catch(() => null);
      for (const entry of await this.io.list("Books")) {
        const name = baseName(entry);
        if (!name.endsWith(".md")) continue;
        const path = `Books/${name}`;
        const fm = parseFrontmatter(await this.io.read(path));
        if (fm.type !== "book" || !fm.book_id) continue;
        // a note kept when its book was removed is not a book
        if (!(await this.io.exists(`_system/books/${fm.book_id}`))) continue;
        out.push({
          bookId: fm.book_id,
          title: fm.title ?? name.replace(/\.md$/, ""),
          name: name.replace(/\.md$/, ""),
          author: fm.author || null,
          notePath: path,
          epubPath: `_system/epubs/${fm.book_id}.epub`,
          kind: "book",
        });
      }
      for (const entry of await this.io.list("_system/bibles")) {
        const id = baseName(entry);
        if (!(await this.io.exists(`_system/bibles/${id}/manifest.json`))) continue;
        out.push({
          bookId: id,
          title: settings?.translations[id] ?? id,
          author: null,
          notePath: "",
          epubPath: `_system/epubs/${id}.epub`,
          kind: "bible",
          translationId: id,
        });
      }
      return out;
    });
  }

  refs(bookId: string): Promise<RefsFile> {
    return this.json<RefsFile>(`_system/books/${bookId}/refs.json`);
  }

  cites(bookId: string): Promise<CitesFile> {
    return this.json<CitesFile>(`_system/books/${bookId}/cites.json`);
  }

  overrides(bookId: string): Promise<OverridesFile> {
    return this.cached(`_system/books/${bookId}/overrides.json`, async () => {
      const p = `_system/books/${bookId}/overrides.json`;
      if (!(await this.io.exists(p))) return { overrides: [] };
      return JSON.parse(await this.io.read(p)) as OverridesFile;
    });
  }

  /** JSON file cached like `json`, or null when it does not exist. */
  private jsonOrNull<T>(path: string): Promise<T | null> {
    return this.cached(path, async () => {
      if (!(await this.io.exists(path))) return null;
      return JSON.parse(await this.io.read(path)) as T;
    });
  }

  /** Verse sections of a commentary, or null for a book imported before they existed. */
  sections(bookId: string): Promise<SectionsFile | null> {
    return this.jsonOrNull<SectionsFile>(`_system/books/${bookId}/sections.json`);
  }

  greekChapter(book: string, chapter: number): Promise<GreekChapter | null> {
    return this.jsonOrNull<GreekChapter>(`_system/greek/tagnt/chapters/${book}/${chapter}.json`);
  }

  lemmaShard(shard: string): Promise<Record<string, LemmaInfo> | null> {
    return this.jsonOrNull<Record<string, LemmaInfo>>(`_system/greek/tagnt/lemmas/${shard}.json`);
  }

  lexiconIndex(id: LexiconId): Promise<BdagIndex | null> {
    return this.jsonOrNull<BdagIndex>(`_system/lexicons/${id}/index.json`);
  }

  lexiconShard(id: LexiconId, shard: string): Promise<Record<string, BdagEntry[]> | null> {
    return this.jsonOrNull<Record<string, BdagEntry[]>>(`_system/lexicons/${id}/entries/${shard}.json`);
  }

  dictIndex(): Promise<DictIndex | null> {
    return this.jsonOrNull<DictIndex>("_system/dictionaries/abd/index.json");
  }

  dictShard(shard: string): Promise<Record<string, DictArticle> | null> {
    return this.jsonOrNull<Record<string, DictArticle>>(`_system/dictionaries/abd/articles/${shard}.json`);
  }

  dictCites(book: string): Promise<Record<string, DictCite[]> | null> {
    return this.jsonOrNull<Record<string, DictCite[]>>(`_system/dictionaries/abd/cites/${book}.json`);
  }

  dictManifest(): Promise<{ title: string } | null> {
    return this.jsonOrNull<{ title: string }>("_system/dictionaries/abd/manifest.json");
  }

  private async mergeAcrossBibles<F, V>(
    key: string, file: string, pick: (f: F) => Record<string, V[]>,
  ): Promise<Record<string, V[]>> {
    return this.cached(key, async () => {
      const merged: Record<string, V[]> = {};
      for (const entry of await this.io.list("_system/bibles")) {
        const p = `_system/bibles/${baseName(entry)}/${file}`;
        if (!(await this.io.exists(p))) continue;
        const data = pick(await this.json<F>(p));
        for (const [k, arr] of Object.entries(data)) (merged[k] ??= []).push(...arr);
      }
      return merged;
    });
  }

  studyNotes(): Promise<Record<string, StudyNote[]>> {
    return this.mergeAcrossBibles<StudyNotesFile, StudyNote>("studyNotes()", "studynotes.json", (f) => f.notes);
  }

  /** Each Bible's study notes with its `source` label (e.g. "NKJV Study Bible"). */
  studyNoteSets(): Promise<{ bibleId: string; source: string; notes: Record<string, StudyNote[]> }[]> {
    return this.cached("studyNoteSets()", async () => {
      const out: { bibleId: string; source: string; notes: Record<string, StudyNote[]> }[] = [];
      for (const entry of await this.io.list("_system/bibles")) {
        const bibleId = baseName(entry);
        const p = `_system/bibles/${bibleId}/studynotes.json`;
        if (!(await this.io.exists(p))) continue;
        const f = await this.json<StudyNotesFile>(p);
        out.push({ bibleId, source: f.source, notes: f.notes });
      }
      return out;
    });
  }

  xrefs(): Promise<XrefsFile["xrefs"]> {
    return this.mergeAcrossBibles<XrefsFile, XrefsFile["xrefs"][string][number]>("xrefs()", "xrefs.json", (f) => f.xrefs);
  }
}

/** Normalize a vault-relative POSIX path; throws ForbiddenWrite on absolute, `..`, empty. */
export function normalizeVaultPath(path: string): string {
  if (typeof path !== "string" || path === "" || path.includes("\\") || path.includes("\0") ||
      path.startsWith("/") || /^[A-Za-z]:/.test(path)) throw new ForbiddenWrite(path, "invalid or absolute path");
  const parts: string[] = [];
  for (const seg of path.split("/")) {
    if (seg === "..") throw new ForbiddenWrite(path, "'..' segment");
    if (seg === "" || seg === ".") continue;
    parts.push(seg);
  }
  if (!parts.length) throw new ForbiddenWrite(path, "empty path");
  return parts.join("/");
}

const OVERRIDES_RE = /^_system\/books\/[^/]+\/overrides\.json$/;
export const ALL_HIGHLIGHTS_BASE = "Highlights/All highlights.base";


/** Split off frontmatter, then cut out the `## Kindle note` section (heading + body). */
function splitMutable(text: string): { rest: string; kindleAt: number } {
  const fm = FM_RE.exec(text);
  const body = fm ? text.slice(fm[0].length) : text;
  const k = KINDLE_RE.exec(body);
  if (!k) return { rest: body, kindleAt: -1 };
  const after = body.slice(k.index + k[0].length);
  const next = /\r?\n## /.exec(after);
  const end = next ? k.index + k[0].length + next.index + 1 : body.length;
  // when the section runs to a following heading, `end` points at that heading's line start
  const finalEnd = next ? end + (after[next.index] === "\r" ? 1 : 0) : end;
  return { rest: body.slice(0, k.index) + body.slice(finalEnd), kindleAt: k.index };
}

/** Throws unless only frontmatter and the Kindle-note section differ between old and next. */
export function assertOnlyMutableChanged(path: string, old: string, next: string): void {
  const o = splitMutable(old);
  const n = splitMutable(next);
  if (o.rest !== n.rest) throw new ForbiddenWrite(path, "transform changed text outside frontmatter and '## Kindle note'");
  if (n.kindleAt >= 0 && n.kindleAt !== o.kindleAt) {
    const m = NOTES_RE.exec(n.rest);
    const canonical = m ? m.index : n.rest.length;
    if (n.kindleAt !== canonical) {
      throw new ForbiddenWrite(path, "'## Kindle note' heading may only be inserted directly before '## Notes' or at the end");
    }
  }
}

/** The only gateway through which the plugin writes to the vault. */
export class SafeWriter {
  constructor(private io: VaultIO, private onWrite?: (path: string) => void) {}

  async writeJson(path: string, data: unknown): Promise<void> {
    const p = normalizeVaultPath(path);
    if (!OVERRIDES_RE.test(p)) throw new ForbiddenWrite(path);
    const tmp = `${p}.tmp`;
    await this.io.write(tmp, JSON.stringify(data, null, 2));
    if (await this.io.exists(p)) await this.io.remove(p);
    await this.io.rename(tmp, p);
    this.onWrite?.(p);
  }

  private requireHighlightNote(path: string, existing = false): string {
    const p = normalizeVaultPath(path);
    if (!p.startsWith("Highlights/") || !p.endsWith(".md")) {
      if (existing && p.endsWith(".md")) throw new HighlightNoteMoved(p);
      throw new ForbiddenWrite(path, "not a highlight note");
    }
    return p;
  }

  async createNote(path: string, text: string): Promise<void> {
    const p = this.requireHighlightNote(path);
    if (await this.io.exists(p)) throw new ForbiddenWrite(path, "already exists");
    await this.mkParent(p);
    await this.io.write(p, text);
    this.onWrite?.(p);
  }

  private async mkParent(p: string): Promise<void> {
    const i = p.lastIndexOf("/");
    if (i > 0) await this.io.mkdir(p.slice(0, i));
  }

  async updateHighlight(path: string, fn: (oldText: string) => string): Promise<void> {
    const p = this.requireHighlightNote(path, true);
    await this.io.process(p, (old) => {
      const next = fn(old);
      assertOnlyMutableChanged(path, old, next);
      return next;
    });
    this.onWrite?.(p);
  }

  /** Move one highlight note to the trash. The only way the plugin removes a note. */
  async trashHighlight(path: string): Promise<void> {
    const p = this.requireHighlightNote(path, true);
    if (parseFrontmatter(await this.io.read(p)).type !== "highlight") throw new ForbiddenWrite(path, "not a highlight note");
    await this.io.trash(p);
    this.onWrite?.(p);
  }

  /** Create-only: writes Highlights/All highlights.base if absent; returns whether it wrote. */
  async createHighlightsBase(text: string): Promise<boolean> {
    if (await this.io.exists(ALL_HIGHLIGHTS_BASE)) return false;
    await this.mkParent(ALL_HIGHLIGHTS_BASE);
    try {
      await this.io.write(ALL_HIGHLIGHTS_BASE, text);
    } catch (e) {
      if (await this.io.exists(ALL_HIGHLIGHTS_BASE)) return false; // lost a race: already exists
      throw e;
    }
    this.onWrite?.(ALL_HIGHLIGHTS_BASE);
    return true;
  }
}

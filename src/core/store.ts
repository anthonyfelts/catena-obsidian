import type {
  BookInfo, CitesFile, OverridesFile, RefsFile, Settings, StudyNote, StudyNotesFile,
  VerseEntry, VerseMap, XrefsFile,
} from "./types";

export interface VaultIO {
  read(path: string): Promise<string>;
  readBinary(path: string): Promise<ArrayBuffer>;
  exists(path: string): Promise<boolean>;
  /** Vault-relative paths (or bare names) of the entries directly inside `dir`. */
  list(dir: string): Promise<string[]>;
  write(path: string, data: string): Promise<void>;
  rename(a: string, b: string): Promise<void>;
  remove(path: string): Promise<void>;
}

export class ForbiddenWrite extends Error {
  constructor(path: string, why = "not on the write allow-list") {
    super(`ForbiddenWrite: ${path} (${why})`);
    this.name = "ForbiddenWrite";
  }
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
    if (path === undefined) { this.cache.clear(); return; }
    this.cache.delete(path);
    this.cache.delete("books()");
    if (/\/(studynotes|xrefs)\.json$/.test(path)) {
      this.cache.delete("studyNotes()");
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
        out.push({
          bookId: fm.book_id,
          title: fm.title ?? name.replace(/\.md$/, ""),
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

function notesTail(text: string): string | null {
  const m = /^## Notes[ \t]*$/m.exec(text);
  return m ? text.slice(m.index) : null;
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

  private requireHighlightNote(path: string): string {
    const p = normalizeVaultPath(path);
    if (!p.startsWith("Highlights/") || !p.endsWith(".md")) throw new ForbiddenWrite(path, "not a highlight note");
    return p;
  }

  async createNote(path: string, text: string): Promise<void> {
    const p = this.requireHighlightNote(path);
    if (await this.io.exists(p)) throw new ForbiddenWrite(path, "already exists");
    await this.io.write(p, text);
    this.onWrite?.(p);
  }

  async updateHighlight(path: string, fn: (oldText: string) => string): Promise<void> {
    const p = this.requireHighlightNote(path);
    const old = await this.io.read(p);
    const next = fn(old);
    if (notesTail(old) !== notesTail(next)) {
      throw new ForbiddenWrite(path, "transform altered the '## Notes' section or what follows");
    }
    if (next === old) return;
    await this.io.write(p, next);
    this.onWrite?.(p);
  }

  /** Create-only: writes Highlights/All highlights.base if absent; returns whether it wrote. */
  async createHighlightsBase(text: string): Promise<boolean> {
    if (await this.io.exists(ALL_HIGHLIGHTS_BASE)) return false;
    await this.io.write(ALL_HIGHLIGHTS_BASE, text);
    this.onWrite?.(ALL_HIGHLIGHTS_BASE);
    return true;
  }
}

/** Add a book to the vault, or import one again after its kind was corrected. */
import type { VaultIO } from "../core/store";
import { parseFrontmatter } from "../core/store";
import { sha256Hex } from "../core/verify";
import { epubMeta, contentFingerprint } from "../core/fingerprint";
import { getRuntime, type Deps, type JobHooks } from "./bibleJob";
import { parseKind, type BookKind } from "./pending";

export type BookPlan = {
  id: string;
  /** File name of the book note, without ".md". */
  name: string;
  kind: BookKind;
  /** The new EPUB; without it, the vault's own copy is imported again. */
  data?: ArrayBuffer;
};
export type BookOutcome = { refs: number; sections: number };

/** The chosen file is a Bible, not a book. */
export class IsBible extends Error {
  constructor(public label: string) {
    super(`This is a Bible (${label}).`);
    this.name = "IsBible";
  }
}

const SETTINGS = "_system/settings.json";
const base = (p: string) => p.split("/").pop() ?? p;

export function kindArgs(k: BookKind): string[] {
  return ["--kind", k.type, "--bible-book", (k.type === "commentary" && k.book) || "none"];
}

export async function runBookJob(deps: Deps, plan: BookPlan, hooks: JobHooks): Promise<BookOutcome> {
  const { io } = deps;
  const copy = `_system/epubs/${plan.id}.epub`;
  const dir = `_system/books/${plan.id}`;
  if (plan.data && ((await io.exists(copy)) || (await io.exists(dir)) || (await io.exists(`_system/bibles/${plan.id}`)))) {
    throw new Error("this vault already has a book with this title; choose another title");
  }
  const settings = JSON.parse(await io.read(SETTINGS)) as { default_translation: string };
  const paths = [SETTINGS, `_system/bibles/${settings.default_translation}/versemap.json`];
  for (const p of await io.list("Books")) if (p.endsWith(".md")) paths.push(`Books/${base(p)}`);
  for (const p of await io.list(dir)) if (p.endsWith(".json")) paths.push(`${dir}/${base(p)}`);
  if (!plan.data) paths.push(copy);

  const files = new Map<string, ArrayBuffer>();
  for (const p of paths) files.set(`vault/${p}`, await io.readBinary(p));
  if (plan.data) files.set("input/book.epub", plan.data.slice(0));
  const runtime = await getRuntime(deps, hooks);

  hooks.step("Starting the importer", 0, 0);
  const { result, files: written } = await deps.run({
    files,
    commands: [{ argv: ["import-book", plan.data ? "input/book.epub" : `vault/${copy}`, "--id", plan.id, "--title", plan.name, "--no-original", ...kindArgs(plan.kind)] }],
  }, { runtime, onProgress: hooks.step, signal: hooks.signal });
  if (!result.ok) {
    const bible = /^this is a Bible: (.+)$/.exec(result.error ?? "");
    if (bible) throw new IsBible(bible[1]);
    throw new Error(result.error ?? "the importer failed");
  }
  await deps.writer.check(written, result.deleted);

  hooks.writing();
  await deps.savePending({ book: plan.id, name: plan.name, kind: plan.kind });
  const w = await deps.writer.write(written, result.deleted, null, (d, t) => hooks.step("Writing to the vault", d, t));
  await deps.savePending(null);
  if (w.skipped.length) console.warn("Catena: book note left alone (markers missing or damaged):", w.skipped);

  const output = result.steps[0].output;
  const count = (re: RegExp) => Number(re.exec(output)?.[1] ?? 0);
  return { refs: count(/^refs: (\d+)/m), sections: count(/^verse sections: (\d+)/m) };
}

// ---- naming ---------------------------------------------------------------------------------

/** Characters Obsidian or a file system does not allow in a note that others link to. */
const BAD_NAME = /[\\/:*?"<>|#^[\]]/g;

export const cleanName = (s: string) => s.replace(BAD_NAME, " ").replace(/\s+/g, " ").trim().replace(/^[. ]+|[. ]+$/g, "");

export function idFromName(name: string): string {
  return name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "book";
}

const SUFFIX = /[\s,]+(?:jr|sr|ii|iii|iv|phd|ph\.d|dr)\.?$/i;

/** "Short title - Surname", from the EPUB's own metadata, or from the file name when its title is only
 * a shop's product number ("B003ISJBT2 EBOK"). */
export function suggestName(title: string, creator: string, fileName = ""): string {
  if (/^B0[0-9A-Z]{8}\b/.test(title)) title = fileName.replace(/\.epub$/i, "").split("(")[0];
  const short = title.split(":")[0].trim() || title.trim();
  const author = creator.trim().replace(SUFFIX, "");
  const surname = author.includes(",") ? author.split(",")[0].trim().replace(SUFFIX, "") : author.split(/\s+/).pop() ?? "";
  return cleanName(surname ? `${short} - ${surname}` : short) || "Untitled";
}

export type BookFile = { data: ArrayBuffer; suggested: string; /** already in this vault under this name */ existing: string | null };

/** Reads the title of a chosen EPUB and whether the vault already has it. */
export async function inspectBook(io: VaultIO, data: ArrayBuffer, books: { bookId: string; name?: string; title: string; kind: string }[], fileName = ""): Promise<BookFile> {
  let meta: { title: string; creator: string };
  try {
    meta = epubMeta(data);
  } catch {
    throw new Error("This is not a readable EPUB file.");
  }
  const sha = await sha256Hex(data);
  for (const b of books) {
    const p = `_system/${b.kind === "bible" ? "bibles" : "books"}/${b.bookId}/manifest.json`;
    if (!(await io.exists(p))) continue;
    if ((JSON.parse(await io.read(p)) as { copy_sha256?: string }).copy_sha256 === sha) return { data, suggested: "", existing: b.name ?? b.title };
  }
  // a note kept when this book was removed: suggest its name, so highlights and links work again
  const fingerprint = await contentFingerprint(data).catch(() => "");
  for (const p of await io.list("Books")) {
    if (!p.endsWith(".md")) continue;
    const fm = parseFrontmatter(await io.read(`Books/${base(p)}`));
    if (fingerprint && fm.type === "book" && fm.content_fingerprint === fingerprint) return { data, suggested: base(p).replace(/\.md$/, ""), existing: null };
  }
  return { data, suggested: suggestName(meta.title, meta.creator, fileName), existing: null };
}

/** The id a new book gets, or why this title can't be used. */
export async function idForNewBook(io: VaultIO, name: string): Promise<{ id: string } | { problem: string }> {
  if (!name) return { problem: "Enter a title." };
  if (cleanName(name) !== name) return { problem: 'A title can\'t contain \\ / : * ? " < > | # ^ [ or ], or start or end with a dot.' };
  const taken = async (id: string) =>
    (await io.exists(`_system/books/${id}`)) || (await io.exists(`_system/epubs/${id}.epub`)) || (await io.exists(`_system/bibles/${id}`));
  const note = `Books/${name}.md`;
  if (await io.exists(note)) {
    const fm = parseFrontmatter(await io.read(note));
    // the note of a removed book is used again
    if (fm.type === "book" && /^[a-z0-9-]+$/.test(fm.book_id ?? "") && !(await taken(fm.book_id))) return { id: fm.book_id };
    return { problem: "There is already a note with this title in Books." };
  }
  const id = idFromName(name);
  for (let n = 1; ; n++) {
    const next = n === 1 ? id : `${id}-${n}`;
    if (!(await taken(next))) return { id: next };
  }
}

/** What was chosen for an imported book; worked out from its data when it was imported without saying. */
export async function currentKind(io: VaultIO, id: string): Promise<BookKind> {
  const dir = `_system/books/${id}`;
  const p = JSON.parse(await io.read(`${dir}/profile.json`)) as { kind?: string; default_book?: string | null; section_style?: string };
  if (p.kind) return parseKind({ type: p.kind, book: p.default_book ?? null }) ?? { type: "other" };
  if (p.default_book) return { type: "commentary", book: p.default_book };
  return p.section_style && p.section_style !== "none" ? { type: "commentary", book: null } : { type: "other" };
}

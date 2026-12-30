/** Set up a vault or change its default Bible: gather files, run the importer, ask, write. */
import type { Settings, VerseMap } from "../core/types";
import { sha256Hex } from "../core/verify";
import { ABBOTT_SMITH, BSB_EPUB, GREEK_FILES, RUNTIME_FILES, WHEELS, type Asset, type Downloads } from "./downloads";
import type { ImportIO, ImportWriter } from "./importWriter";
import type { PendingImport } from "./pending";
import { Cancelled, throwIfCancelled, type Command, type RunImporter, type Runtime } from "./runner";

export type BibleChoice =
  | { kind: "bsb" }
  /** The user's own EPUB. */
  | { kind: "epub"; data: ArrayBuffer }
  /** Already in this vault. */
  | { kind: "imported"; id: string };
export type BiblePlan = {
  bible: BibleChoice;
  greek: boolean;
  /** Only add it as another translation; study pages and Greek stay as they are. */
  addOnly?: boolean;
};

export type Change = { from: string; to: string; pages: number; missing: string[] };
export type JobHooks = {
  step(text: string, done: number, total: number): void;
  /** From here on the job can no longer be cancelled. */
  writing(): void;
  signal: AbortSignal;
};
export type Hooks = JobHooks & {
  /** Called before study pages that already exist are changed. False leaves the vault untouched. */
  confirm(change: Change): Promise<boolean>;
};
export type Outcome = {
  label: string;
  created: number;
  updated: number;
  /** Study pages left alone because their markers are missing or damaged. */
  skipped: string[];
  /** Set when the Greek or its lexicon could not be imported; the Bible was. */
  greekError?: string;
};
export type Deps = {
  io: ImportIO;
  writer: ImportWriter;
  downloads: Downloads;
  run: RunImporter;
  /** `run` is Python inside Obsidian and needs its runtime downloaded. */
  builtIn: boolean;
  savePending(p: PendingImport | null): Promise<void>;
};

export const abbottSmithCommand = ["import-lexicon", `input/${ABBOTT_SMITH.name}`, "--lexicon", "abbott-smith", "--no-original"];

const PARALLEL = 32;
const SETTINGS = "_system/settings.json";
const GREEK_MANIFEST = "_system/greek/tagnt/manifest.json";
const json = <T>(b: ArrayBuffer | Uint8Array | undefined): T | null => (b ? JSON.parse(new TextDecoder().decode(b)) as T : null);

/** What a plan has to download, before looking at what is already kept. */
export function neededAssets(bible: BibleChoice["kind"], greek: boolean, builtIn: boolean): Asset[] {
  return [...(builtIn ? [...RUNTIME_FILES, ...WHEELS] : []), ...(bible === "bsb" ? [BSB_EPUB] : []), ...(greek ? [...GREEK_FILES, ABBOTT_SMITH] : [])];
}

/** Verses `before` has text for and `after` does not, like "Mark 11:26". */
export function missingVerses(before: VerseMap | null, after: VerseMap | null): string[] {
  const out: string[] = [];
  for (const [book, chapters] of Object.entries(before?.books ?? {})) {
    for (const [c, verses] of Object.entries(chapters)) {
      for (const v of Object.keys(verses)) if (!after?.books[book]?.[c]?.[v]) out.push(`${book} ${c}:${v}`);
    }
  }
  return out;
}

async function listFiles(io: ImportIO, dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await io.list(dir)) {
    const path = entry.includes("/") ? entry : `${dir}/${entry}`;
    if (/\.[a-z]+$/i.test(path)) out.push(path);
    else out.push(...(await listFiles(io, path)));
  }
  return out;
}

/** Copies of the vault files the importer looks at. */
async function stageVault(io: ImportIO, hooks: JobHooks): Promise<Map<string, ArrayBuffer>> {
  const paths = [
    ...(await listFiles(io, "_system/bibles")).filter((p) => p.endsWith(".json")),
    ...(await listFiles(io, "Bible")).filter((p) => p.endsWith(".md")),
  ];
  for (const p of [SETTINGS, GREEK_MANIFEST]) if (await io.exists(p)) paths.push(p);
  const out = new Map<string, ArrayBuffer>();
  for (let i = 0; i < paths.length; i += PARALLEL) {
    throwIfCancelled(hooks.signal);
    await Promise.all(paths.slice(i, i + PARALLEL).map(async (p) => out.set(`vault/${p}`, await io.readBinary(p))));
    hooks.step("Reading the vault", Math.min(i + PARALLEL, paths.length), paths.length);
  }
  // The importer replaces these as a whole and never reads them: it only has to know they exist.
  for (const p of await listFiles(io, "_system/greek/tagnt")) if (p !== GREEK_MANIFEST) out.set(`vault/${p}`, new ArrayBuffer(0));
  return out;
}

export async function getAssets(downloads: Downloads, assets: Asset[], hooks: JobHooks): Promise<Map<string, ArrayBuffer>> {
  const total = assets.reduce((n, a) => n + a.size, 0);
  const out = new Map<string, ArrayBuffer>();
  let done = 0;
  for (const a of assets) {
    hooks.step(`Downloading: ${a.label}`, done, total);
    out.set(a.name, await downloads.get(a, hooks.signal));
    done += a.size;
  }
  throwIfCancelled(hooks.signal);
  return out;
}

const runtimeOf = (got: Map<string, ArrayBuffer>, wheels = WHEELS): Runtime => ({
  files: Object.fromEntries(RUNTIME_FILES.map((a) => [a.name, got.get(a.name)!])),
  wheels: wheels.map((a) => got.get(a.name)!),
});

export async function getRuntime({ downloads, builtIn }: Deps, hooks: JobHooks, extra: Asset[] = []): Promise<Runtime | undefined> {
  if (!builtIn) return undefined;
  const wheels = [...WHEELS, ...extra];
  return runtimeOf(await getAssets(downloads, [...RUNTIME_FILES, ...wheels], hooks), wheels);
}

/** The plan's Bible as an id already in this vault, when it is one. */
async function inVault(io: ImportIO, bible: BibleChoice, staged: Map<string, ArrayBuffer>): Promise<string | null> {
  if (bible.kind === "imported") return bible.id;
  if (bible.kind === "bsb") return (await io.exists("_system/epubs/bsb.epub")) ? "bsb" : null;
  const sha = await sha256Hex(bible.data);
  for (const [path, data] of staged) {
    const id = /^vault\/_system\/bibles\/([^/]+)\/manifest\.json$/.exec(path)?.[1];
    if (id && json<{ copy_sha256?: string }>(data)?.copy_sha256 === sha && (await io.exists(`_system/epubs/${id}.epub`))) return id;
  }
  return null;
}

export async function runBibleJob(deps: Deps, plan: BiblePlan, hooks: Hooks): Promise<Outcome> {
  const { io, writer, downloads, run } = deps;
  const files = await stageVault(io, hooks);
  const greek = !plan.addOnly && (plan.greek || files.has(`vault/${GREEK_MANIFEST}`)); // follows the default Bible's verse numbers
  // a change of Bible leaves the lexicons alone: their entries don't depend on verse numbers
  const lexicon = !plan.addOnly && plan.greek;
  const id = await inVault(io, plan.bible, files);
  const got = await getAssets(downloads, neededAssets(id ? "imported" : plan.bible.kind, greek, deps.builtIn).filter((a) => a !== ABBOTT_SMITH || lexicon), hooks);
  const runtime = deps.builtIn ? runtimeOf(got) : undefined;

  const commands: Command[] = [];
  if (id) {
    const copy = `_system/epubs/${id}.epub`;
    files.set(`vault/${copy}`, await io.readBinary(copy));
    commands.push({ argv: plan.addOnly ? ["import-bible", `vault/${copy}`, "--profile", id] : ["set-default", id] });
  } else {
    const bsb = plan.bible.kind === "bsb";
    files.set("input/bible.epub", plan.bible.kind === "epub" ? plan.bible.data.slice(0) : got.get(BSB_EPUB.name)!);
    commands.push({ argv: ["import-bible", "input/bible.epub", "--profile", bsb ? "bsb" : "auto", ...(plan.addOnly ? [] : ["--default", "--allow-skipped"]), "--no-original"] });
  }
  if (greek) {
    for (const a of GREEK_FILES) files.set(`input/${a.name}`, got.get(a.name)!);
    commands.push({ argv: ["import-greek-nt", ...GREEK_FILES.map((a) => `input/${a.name}`), "--no-original"], optional: true });
  }
  if (lexicon) {
    files.set(`input/${ABBOTT_SMITH.name}`, got.get(ABBOTT_SMITH.name)!);
    commands.push({ argv: abbottSmithCommand, optional: true });
  }

  // read what is needed later now: the staged files move to the worker
  const before = json<Settings>(files.get(`vault/${SETTINGS}`));
  const from = before?.default_translation ?? null;
  const oldMap = from ? json<VerseMap>(files.get(`vault/_system/bibles/${from}/versemap.json`)) : null;
  const known = new Set([...files.keys()].filter((p) => p.startsWith("vault/")).map((p) => p.slice(6)));
  const maps = new Map([...files].filter(([p]) => p.endsWith("/versemap.json")).map(([p, b]) => [p.slice(6), b.slice(0)]));

  hooks.step("Starting the importer", 0, 0);
  const { result, files: written } = await run({ files, commands }, { runtime, onProgress: hooks.step, signal: hooks.signal });
  if (!result.ok) throw new Error(result.error ?? "the importer failed");

  const settings = json<Settings>(written.get(SETTINGS)) ?? before;
  const added = [...written.keys()].map((p) => /^_system\/bibles\/([^/]+)\/profile\.json$/.exec(p)?.[1]).find(Boolean);
  const to = plan.addOnly ? id ?? added : settings?.default_translation;
  if (!settings || !to) throw new Error("the importer did not set a default Bible");
  const label = settings.translations[to] ?? to;
  await writer.check(written, result.deleted);

  const pages = [...written.keys()].filter((p) => p.startsWith("Bible/") && known.has(p)).length;
  if (pages) {
    const mapPath = `_system/bibles/${to}/versemap.json`;
    const newMap = json<VerseMap>(written.get(mapPath) ?? maps.get(mapPath));
    const missing = from && from !== to ? missingVerses(oldMap, newMap) : [];
    if (!(await hooks.confirm({ from: (from && before?.translations[from]) || "", to: label, pages, missing }))) throw new Cancelled();
  }
  throwIfCancelled(hooks.signal);

  hooks.writing();
  await deps.savePending(plan.addOnly ? { translation: to } : { bible: to, greek });
  const w = await writer.write(written, result.deleted, label, (d, t) => hooks.step("Writing to the vault", d, t));
  // a nicety: the import is complete without it
  if (!plan.addOnly) await writer.welcome().catch((e) => console.error("Catena: welcome note", e));
  await deps.savePending(null);

  const manifest = json<{ skipped?: string[] }>(written.get(`_system/bibles/${to}/manifest.json`));
  const greekStep = result.steps.find((s) => s.code && ["import-greek-nt", "import-lexicon"].includes(s.argv[0]));
  return {
    label, created: w.created, updated: w.updated,
    skipped: [...new Set([...(manifest?.skipped ?? []), ...w.skipped])].sort(),
    ...(greekStep ? { greekError: greekStep.error ?? "unknown error" } : {}),
  };
}

/** The plan that finishes an interrupted import, or null when its EPUB never reached the vault. */
export async function resumePlan(io: ImportIO, p: Exclude<PendingImport, { book: string } | { lexicon: string } | { dictionary: string }>): Promise<BiblePlan | null> {
  const id = "bible" in p ? p.bible : p.translation;
  const rest = "bible" in p ? { greek: p.greek } : { greek: false, addOnly: true };
  if (await io.exists(`_system/epubs/${id}.epub`)) return { bible: { kind: "imported", id }, ...rest };
  return id === "bsb" ? { bible: { kind: "bsb" }, ...rest } : null;
}

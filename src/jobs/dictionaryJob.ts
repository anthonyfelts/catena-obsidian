/** Add a Bible dictionary: Tyndale's (free, downloaded) or the user's own Anchor PDF. */
import { DICTIONARY_NAMES } from "../core/dictionary";
import type { Settings } from "../core/types";
import { getAssets, getRuntime, type Deps, type JobHooks } from "./bibleJob";
import { PYPDF, TYNDALE } from "./downloads";

export type DictionaryPlan = { id: "tyndale" } | { id: "abd"; data: ArrayBuffer };
export type DictionaryOutcome = { articles: number };

const SETTINGS = "_system/settings.json";
const base = (p: string) => p.split("/").pop() ?? p;

export async function runDictionaryJob(deps: Deps, plan: DictionaryPlan, hooks: JobHooks): Promise<DictionaryOutcome> {
  const { io } = deps;
  const files = new Map<string, ArrayBuffer>();
  // verse links follow the default Bible's verse numbers
  const bible = (await io.exists(SETTINGS)) ? (JSON.parse(await io.read(SETTINGS)) as Settings).default_translation : null;
  const map = `_system/bibles/${bible}/versemap.json`;
  if (!bible || !(await io.exists(map))) throw new Error("add a Bible first");
  for (const p of [SETTINGS, map]) files.set(`vault/${p}`, await io.readBinary(p));
  // replaced as a whole: the importer only has to know which files exist
  for (const dir of ["articles", "cites"].map((d) => `_system/dictionaries/${plan.id}/${d}`)) {
    for (const p of await io.list(dir)) if (p.endsWith(".json")) files.set(`vault/${dir}/${base(p)}`, new ArrayBuffer(0));
  }

  let argv = ["import-tyndale-dictionary", `input/${TYNDALE.name}`, "--no-original"];
  if (plan.id === "abd") {
    files.set("input/anchor.pdf", plan.data.slice(0));
    argv = ["import-dictionary", "input/anchor.pdf", "--id", "abd", "--title", DICTIONARY_NAMES.abd, "--no-original"];
  } else files.set(`input/${TYNDALE.name}`, (await getAssets(deps.downloads, [TYNDALE], hooks)).get(TYNDALE.name)!);
  const runtime = await getRuntime(deps, hooks, plan.id === "abd" ? [PYPDF] : []);

  hooks.step("Starting the importer", 0, 0);
  const { result, files: written } = await deps.run({ files, commands: [{ argv }] }, { runtime, onProgress: hooks.step, signal: hooks.signal });
  if (!result.ok) throw new Error(result.error ?? "the importer failed");
  await deps.writer.check(written, result.deleted);

  hooks.writing();
  await deps.savePending({ dictionary: plan.id });
  await deps.writer.write(written, result.deleted, null, (d, t) => hooks.step("Writing to the vault", d, t));
  await deps.savePending(null);
  const manifest = written.get(`_system/dictionaries/${plan.id}/manifest.json`);
  return { articles: manifest ? (JSON.parse(new TextDecoder().decode(manifest)) as DictionaryOutcome).articles : 0 };
}

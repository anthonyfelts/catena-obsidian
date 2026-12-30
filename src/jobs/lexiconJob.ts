/** Add a Greek lexicon: Abbott-Smith (free, downloaded) or the user's own BDAG file. */
import { ABBOTT_SMITH } from "./downloads";
import { abbottSmithCommand, getAssets, getRuntime, type Deps, type JobHooks } from "./bibleJob";

export type LexiconPlan = { id: "abbott-smith" } | { id: "bdag"; data: ArrayBuffer };
export type LexiconOutcome = { entries: number };

const LEMMAS = "_system/greek/tagnt/lemmas";
const base = (p: string) => p.split("/").pop() ?? p;

export async function runLexiconJob(deps: Deps, plan: LexiconPlan, hooks: JobHooks): Promise<LexiconOutcome> {
  const { io } = deps;
  const files = new Map<string, ArrayBuffer>();
  for (const p of await io.list(LEMMAS)) if (p.endsWith(".json")) files.set(`vault/${LEMMAS}/${base(p)}`, await io.readBinary(`${LEMMAS}/${base(p)}`));
  if (!files.size) throw new Error("add the Greek New Testament first");
  // replaced as a whole: the importer only has to know which files exist
  const entries = `_system/lexicons/${plan.id}/entries`;
  for (const p of await io.list(entries)) if (p.endsWith(".json")) files.set(`vault/${entries}/${base(p)}`, new ArrayBuffer(0));

  let argv = abbottSmithCommand;
  if (plan.id === "bdag") {
    files.set("input/bdag.html", plan.data.slice(0));
    argv = ["import-lexicon", "input/bdag.html", "--lexicon", "bdag", "--no-original"];
  } else files.set(`input/${ABBOTT_SMITH.name}`, (await getAssets(deps.downloads, [ABBOTT_SMITH], hooks)).get(ABBOTT_SMITH.name)!);
  const runtime = await getRuntime(deps, hooks);

  hooks.step(plan.id === "bdag" ? "Reading BDAG" : "Starting the importer", 0, 0);
  const { result, files: written } = await deps.run({ files, commands: [{ argv }] }, { runtime, onProgress: hooks.step, signal: hooks.signal });
  if (!result.ok) throw new Error(result.error ?? "the importer failed");
  await deps.writer.check(written, result.deleted);

  hooks.writing();
  await deps.savePending({ lexicon: plan.id });
  await deps.writer.write(written, result.deleted, null, (d, t) => hooks.step("Writing to the vault", d, t));
  await deps.savePending(null);
  return { entries: Number(/^entries: (\d+)/m.exec(result.steps[0].output)?.[1] ?? 0) };
}

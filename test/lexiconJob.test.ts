import { describe, expect, it, vi } from "vitest";
import { runLexiconJob } from "../src/jobs/lexiconJob";
import type { Downloads } from "../src/jobs/downloads";
import { ImportWriter } from "../src/jobs/importWriter";
import { parsePending } from "../src/jobs/pending";
import type { JobInput, RunImporter } from "../src/jobs/runner";
import { bytes, memImportIO } from "./stubs/memImportIO";

const L = "_system/greek/tagnt/lemmas/alpha.json";
const D = "_system/lexicons/bdag";

function setup(vault: Record<string, string>, out: Record<string, string>, over: { error?: string; deleted?: string[] } = {}) {
  const io = memImportIO(vault);
  const inputs: JobInput[] = [];
  const run: RunImporter = async (input) => {
    inputs.push(input);
    return {
      result: { ok: !over.error, error: over.error, deleted: over.deleted ?? [], written: Object.keys(out), steps: [{ argv: input.commands[0].argv, code: 0, output: "entries: 12\nskipped" }] },
      files: new Map(Object.entries(out).map(([k, v]) => [k, new Uint8Array(bytes(v))])),
    };
  };
  const get = vi.fn(async (a: { name: string }) => bytes(a.name));
  const savePending = vi.fn(async () => {});
  const deps = { io, writer: new ImportWriter(io), downloads: { get } as unknown as Downloads, run, builtIn: true, savePending };
  const hooks = { step: vi.fn(), writing: vi.fn(), signal: new AbortController().signal };
  return { io, inputs, get, savePending, go: (p: Parameters<typeof runLexiconJob>[1]) => runLexiconJob(deps, p, hooks) };
}

describe("runLexiconJob", () => {
  it("imports the user's BDAG file, replacing an earlier import, with the manifest last", async () => {
    const t = setup({ [L]: "{}", [`${D}/entries/old.json`]: "{}" },
      { [`${D}/manifest.json`]: "{}", [`${D}/index.json`]: "{}", [`${D}/entries/alpha.json`]: "{}" }, { deleted: [`${D}/entries/old.json`] });
    expect(await t.go({ id: "bdag", data: bytes("BDAG") })).toEqual({ entries: 12 });
    expect(t.inputs[0].commands[0].argv).toEqual(["import-lexicon", "input/bdag.html", "--lexicon", "bdag", "--no-original"]);
    expect(t.inputs[0].files.has(`vault/${L}`)).toBe(true);
    expect(t.io.log[t.io.log.length - 1]).toBe(`${D}/manifest.json`);
    expect(t.io.files.has(`${D}/entries/old.json`)).toBe(false);
    expect(t.savePending.mock.calls).toEqual([[{ lexicon: "bdag" }], [null]]);
  });
  it("downloads Abbott-Smith", async () => {
    const t = setup({ [L]: "{}" }, {});
    await t.go({ id: "abbott-smith" });
    expect(t.inputs[0].files.has("input/tbesg.txt")).toBe(true);
    expect(t.inputs[0].commands[0].argv).toContain("abbott-smith");
  });
  it("changes nothing without the Greek text, or when the file is something else", async () => {
    const none = setup({}, {});
    await expect(none.go({ id: "abbott-smith" })).rejects.toThrow("Greek New Testament first");
    const bad = setup({ [L]: "{}" }, {}, { error: "this is not the BDAG HTML file Catena knows" });
    await expect(bad.go({ id: "bdag", data: bytes("x") })).rejects.toThrow("not the BDAG");
    for (const t of [none, bad]) { expect(t.io.log).toEqual([]); expect(t.savePending).not.toHaveBeenCalled(); }
  });
  it("may write only the two lexicons it knows", async () => {
    const t = setup({ [L]: "{}" }, { "_system/lexicons/other/index.json": "{}" });
    await expect(t.go({ id: "abbott-smith" })).rejects.toThrow("ForbiddenWrite");
  });
  it("remembers an interrupted import", () => {
    expect(parsePending({ lexicon: "bdag" })).toEqual({ lexicon: "bdag" });
    expect(parsePending({ lexicon: "../x" })).toBeNull();
  });
});

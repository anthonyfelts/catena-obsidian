import { describe, expect, it, vi } from "vitest";
import { missingVerses, resumePlan, runBibleJob, type BiblePlan, type Hooks } from "../src/jobs/bibleJob";
import { Downloads } from "../src/jobs/downloads";
import { ImportWriter } from "../src/jobs/importWriter";
import { workerRunner, type FromWorker, type JobInput, type RunImporter } from "../src/jobs/runner";
import { STOCK_WELCOME, WELCOME } from "../src/jobs/welcome";
import { REGION_END, REGION_START } from "../src/core/verify";
import { bytes, memImportIO } from "./stubs/memImportIO";

const page = (label: string, text: string, notes = "") => `---\ntext: ${label}\n---\n${REGION_START}\n${text}\n${REGION_END}\n${notes}`;
const P = "Bible/Genesis/Genesis 1.md";
const map = (verses: string[]) => JSON.stringify({ books: { Genesis: { 1: Object.fromEntries(verses.map((v) => [v, { text: "x" }])) } } });
const SETTINGS = "_system/settings.json";
const NASB = {
  [SETTINGS]: JSON.stringify({ default_translation: "nasb2020", translations: { nasb2020: "NASB 2020" } }),
  "_system/bibles/nasb2020/versemap.json": map(["1", "2"]),
  "_system/bibles/nasb2020/manifest.json": "{}",
  "_system/epubs/nasb2020.epub": "NASB",
  [P]: page("NASB 2020", "old", "mine"),
};
const BSB_OUT = {
  [SETTINGS]: JSON.stringify({ default_translation: "bsb", translations: { nasb2020: "NASB 2020", bsb: "BSB" } }),
  "_system/bibles/bsb/versemap.json": map(["1"]),
  "_system/bibles/bsb/manifest.json": "{}",
  "_system/epubs/bsb.epub": "BSB",
  [P]: page("BSB", "new", "mine"),
};

function setup(vault: Record<string, string>, output: Record<string, string> = BSB_OUT, over: Partial<{ ok: boolean; error: string; greekCode: number }> = {}) {
  const io = memImportIO(vault);
  const inputs: JobInput[] = [];
  const run: RunImporter = async (input) => {
    inputs.push({ files: new Map(input.files), commands: input.commands });
    return {
      result: {
        ok: over.ok ?? true, error: over.error, deleted: [], written: Object.keys(output),
        steps: input.commands.map((c) => ({ argv: c.argv, code: c.optional ? over.greekCode ?? 0 : 0, output: "", error: over.greekCode ? "no Greek" : undefined })),
      },
      files: new Map(Object.entries(output).map(([k, v]) => [k, new Uint8Array(bytes(v))])),
    };
  };
  const downloads = { get: vi.fn(async (a: { name: string }) => bytes(a.name)) } as unknown as Downloads;
  const savePending = vi.fn(async () => {});
  const abort = new AbortController();
  const hooks = { step: vi.fn(), confirm: vi.fn(async () => true), writing: vi.fn(), signal: abort.signal } satisfies Hooks;
  const go = (plan: BiblePlan, r: RunImporter = run) => runBibleJob({ io, writer: new ImportWriter(io), downloads, run: r, builtIn: true, savePending }, plan, hooks);
  return { io, inputs, downloads, savePending, hooks, abort, go };
}

describe("runBibleJob", () => {
  it("sets up an empty vault without asking anything", async () => {
    const t = setup({});
    const r = await t.go({ bible: { kind: "bsb" }, greek: true });
    expect(r).toMatchObject({ label: "BSB", created: 1, updated: 0, skipped: [] });
    expect(t.hooks.confirm).not.toHaveBeenCalled();
    expect(t.inputs[0].commands.map((c) => c.argv[0])).toEqual(["import-bible", "import-greek-nt", "import-lexicon"]);
    expect(t.savePending.mock.calls).toEqual([[{ bible: "bsb", greek: true }], [null]]);
  });

  it("replaces Obsidian's own welcome note, and no other", async () => {
    const after = async (note: string | null, plan: Partial<BiblePlan> = {}) => {
      const t = setup(note === null ? {} : { "Welcome.md": note });
      await t.go({ bible: { kind: "bsb" }, greek: false, ...plan });
      return t.io.files.has("Welcome.md") ? t.io.text("Welcome.md") : null;
    };
    expect(await after(STOCK_WELCOME)).toBe(WELCOME);
    expect(await after(`${STOCK_WELCOME.replace(/\n/g, "\r\n")}\r\n`)).toBe(WELCOME);
    expect(await after(STOCK_WELCOME.replace("you're", "you are"))).toBe(WELCOME);
    expect(await after(`${STOCK_WELCOME}\n\nMy first note`)).toBe(`${STOCK_WELCOME}\n\nMy first note`);
    expect(await after("")).toBe("");
    expect(await after(null)).toBeNull();
  });

  it("finishes the import when the welcome note can't be written", async () => {
    const t = setup({ "Welcome.md": STOCK_WELCOME });
    t.io.failOn = "Welcome.md";
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await t.go({ bible: { kind: "bsb" }, greek: false })).toMatchObject({ created: 1 });
    expect(t.savePending).toHaveBeenLastCalledWith(null);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it("asks before changing pages, naming the verses the new Bible lacks", async () => {
    const t = setup(NASB);
    const r = await t.go({ bible: { kind: "bsb" }, greek: false });
    expect(t.hooks.confirm).toHaveBeenCalledWith({ from: "NASB 2020", to: "BSB", pages: 1, missing: ["Genesis 1:2"] });
    expect(r.updated).toBe(1);
    expect(t.io.text(P)).toBe(page("BSB", "new", "mine"));
  });

  it("leaves the vault untouched when the answer is no, the import fails, or it is cancelled", async () => {
    const no = setup(NASB);
    no.hooks.confirm.mockResolvedValue(false);
    await expect(no.go({ bible: { kind: "bsb" }, greek: false })).rejects.toThrow("Cancelled");
    const bad = setup(NASB, {}, { ok: false, error: "this is not a Bible layout Catena knows" });
    await expect(bad.go({ bible: { kind: "epub", data: bytes("x") }, greek: false })).rejects.toThrow("not a Bible layout");
    const stop = setup(NASB);
    stop.abort.abort();
    await expect(stop.go({ bible: { kind: "bsb" }, greek: false })).rejects.toThrow("Cancelled");
    for (const t of [no, bad, stop]) {
      expect(t.io.log).toEqual([]);
      expect(t.savePending).not.toHaveBeenCalled();
    }
  });

  it("switches from the vault's own copy when the Bible is already here", async () => {
    const t = setup({ ...NASB, "_system/epubs/bsb.epub": "BSB" });
    await t.go({ bible: { kind: "bsb" }, greek: false });
    expect(t.inputs[0].commands).toEqual([{ argv: ["set-default", "bsb"] }]);
    expect(t.inputs[0].files.has("vault/_system/epubs/bsb.epub")).toBe(true);
    expect((t.downloads.get as ReturnType<typeof vi.fn>).mock.calls.some(([a]) => a.name === "bsb.epub")).toBe(false);
  });

  it("recognises the user's own EPUB when the vault already has it", async () => {
    const { sha256Hex } = await import("../src/core/verify");
    const t = setup({ ...NASB, "_system/bibles/nasb2020/manifest.json": JSON.stringify({ copy_sha256: await sha256Hex("NASB") }) }, {});
    await t.go({ bible: { kind: "epub", data: bytes("NASB") }, greek: false });
    expect(t.inputs[0].commands[0].argv).toEqual(["set-default", "nasb2020"]);
  });

  it("imports Greek again after a switch when the vault has it, and survives its failure", async () => {
    const t = setup({ ...NASB, "_system/greek/tagnt/manifest.json": "{}", "_system/greek/tagnt/lemmas/a.json": "{\"big\":1}" }, BSB_OUT, { greekCode: 1 });
    const r = await t.go({ bible: { kind: "bsb" }, greek: false });
    expect(t.inputs[0].commands[1]).toMatchObject({ optional: true });
    expect(t.inputs[0].files.get("vault/_system/greek/tagnt/lemmas/a.json")!.byteLength).toBe(0);
    expect(r.greekError).toBe("no Greek");
    expect(t.inputs[0].commands).toHaveLength(2); // the lexicons don't depend on the Bible
  });

  it("remembers an interrupted write", async () => {
    const t = setup(NASB);
    t.io.failOn = "_system/bibles/bsb/manifest.json";
    await expect(t.go({ bible: { kind: "bsb" }, greek: false })).rejects.toThrow("disk full");
    expect(t.savePending.mock.calls).toEqual([[{ bible: "bsb", greek: false }]]);
    expect(await resumePlan(t.io, { bible: "bsb", greek: false })).toEqual({ bible: { kind: "imported", id: "bsb" }, greek: false });
    expect(await resumePlan(memImportIO(), { bible: "bsb", greek: true })).toEqual({ bible: { kind: "bsb" }, greek: true });
    expect(await resumePlan(memImportIO(), { bible: "esv2007", greek: true })).toBeNull();
  });
});

it("missingVerses lists only what is lost", () => {
  const m = (v: string[]) => JSON.parse(map(v));
  expect(missingVerses(m(["1", "2"]), m(["2", "3"]))).toEqual(["Genesis 1:1"]);
  expect(missingVerses(null, m(["1"]))).toEqual([]);
});

describe("workerRunner", () => {
  class FakeWorker {
    onmessage: ((e: { data: FromWorker }) => void) | null = null;
    onerror: ((e: { message: string }) => void) | null = null;
    terminate = vi.fn();
    postMessage = vi.fn();
  }
  const start = (signal?: AbortSignal) => {
    const w = new FakeWorker();
    const onProgress = vi.fn();
    const p = workerRunner(() => w as unknown as Worker, {})({ files: new Map(), commands: [] }, { runtime: { files: {}, wheels: [] }, signal, onProgress });
    return { w, p, onProgress };
  };
  it("reports progress, returns the files and stops the worker", async () => {
    const { w, p, onProgress } = start();
    w.onmessage!({ data: { type: "progress", step: "s", done: 1, total: 2 } });
    w.onmessage!({ data: { type: "done", result: { ok: true, steps: [], written: ["a"], deleted: [] }, files: [["a", bytes("x")]] } });
    expect((await p).files.get("a")).toEqual(new Uint8Array(bytes("x")));
    expect(onProgress).toHaveBeenCalledWith("s", 1, 2);
    expect(w.terminate).toHaveBeenCalledTimes(1);
  });
  it("stops the worker on error and on cancel", async () => {
    const a = start();
    a.w.onerror!({ message: "boom" });
    await expect(a.p).rejects.toThrow("boom");
    const c = new AbortController();
    const b = start(c.signal);
    c.abort();
    await expect(b.p).rejects.toThrow("Cancelled");
    expect(a.w.terminate).toHaveBeenCalled();
    expect(b.w.terminate).toHaveBeenCalled();
  });
});

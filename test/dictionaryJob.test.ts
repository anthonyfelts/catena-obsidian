import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { runDictionaryJob } from "../src/jobs/dictionaryJob";
import { type Downloads, PYPDF } from "../src/jobs/downloads";
import { ImportWriter } from "../src/jobs/importWriter";
import { parsePending } from "../src/jobs/pending";
import type { JobInput, RunImporter, Runtime } from "../src/jobs/runner";
import { bytes, memImportIO } from "./stubs/memImportIO";

const D = "_system/dictionaries";
const VAULT = { "_system/settings.json": '{"default_translation":"bsb","translations":{"bsb":"BSB"}}', "_system/bibles/bsb/versemap.json": "{}" };

function setup(vault: Record<string, string>, out: Record<string, string>, over: { error?: string; deleted?: string[] } = {}) {
  const io = memImportIO(vault);
  const inputs: (JobInput & { runtime?: Runtime })[] = [];
  const run: RunImporter = async (input, { runtime }) => {
    inputs.push({ ...input, runtime });
    return {
      result: { ok: !over.error, error: over.error, deleted: over.deleted ?? [], written: Object.keys(out), steps: [] },
      files: new Map(Object.entries(out).map(([k, v]) => [k, new Uint8Array(bytes(v))])),
    };
  };
  const get = vi.fn(async (a: { name: string }) => bytes(a.name));
  const savePending = vi.fn(async () => {});
  const deps = { io, writer: new ImportWriter(io), downloads: { get } as unknown as Downloads, run, builtIn: true, savePending };
  const hooks = { step: vi.fn(), writing: vi.fn(), signal: new AbortController().signal };
  const downloaded = () => get.mock.calls.map(([a]) => a.name);
  return { io, inputs, downloaded, savePending, go: (p: Parameters<typeof runDictionaryJob>[1]) => runDictionaryJob(deps, p, hooks) };
}

describe("runDictionaryJob", () => {
  it("downloads Tyndale's dictionary and replaces an earlier import, with the manifest last", async () => {
    const T = `${D}/tyndale`;
    const t = setup({ ...VAULT, [`${T}/articles/old.json`]: "{}", [`${D}/abd/index.json`]: "anchor" },
      { [`${T}/manifest.json`]: '{"articles":6010}', [`${T}/index.json`]: "{}", [`${T}/articles/a.json`]: "{}", [`${T}/cites/1 John.json`]: "{}" }, { deleted: [`${T}/articles/old.json`] });
    expect(await t.go({ id: "tyndale" })).toEqual({ articles: 6010 });
    expect(t.inputs[0].commands[0].argv).toEqual(["import-tyndale-dictionary", "input/tobd.zip", "--no-original"]);
    expect([...t.inputs[0].files.keys()].sort()).toEqual(["input/tobd.zip", "vault/_system/bibles/bsb/versemap.json", `vault/${T}/articles/old.json`, "vault/_system/settings.json"].sort());
    expect(t.downloaded()).not.toContain(PYPDF.name);
    expect(t.io.log[t.io.log.length - 1]).toBe(`${T}/manifest.json`);
    expect(t.io.files.has(`${T}/articles/old.json`)).toBe(false);
    expect(t.io.files.has(`${D}/abd/index.json`)).toBe(true);
    expect(t.savePending.mock.calls).toEqual([[{ dictionary: "tyndale" }], [null]]);
  });
  it("gives the user's Anchor PDF to an importer that can read PDFs", async () => {
    const t = setup(VAULT, { [`${D}/abd/manifest.json`]: '{"articles":4789}' });
    expect(await t.go({ id: "abd", data: bytes("PDF") })).toEqual({ articles: 4789 });
    expect(t.inputs[0].commands[0].argv).toEqual(["import-dictionary", "input/anchor.pdf", "--id", "abd", "--title", "Anchor Bible Dictionary", "--no-original"]);
    expect(t.downloaded()).toContain(PYPDF.name);
    expect(t.inputs[0].runtime!.wheels.length).toBe(3);
  });
  it("changes nothing without a Bible, or when the file is something else", async () => {
    const none = setup({}, {});
    await expect(none.go({ id: "tyndale" })).rejects.toThrow("add a Bible first");
    const bad = setup(VAULT, {}, { error: "this is not the Anchor Bible Dictionary PDF" });
    await expect(bad.go({ id: "abd", data: bytes("x") })).rejects.toThrow("not the Anchor");
    for (const t of [none, bad]) { expect(t.io.log).toEqual([]); expect(t.savePending).not.toHaveBeenCalled(); }
  });
  it("may write only the dictionaries it knows", async () => {
    const t = setup(VAULT, { [`${D}/other/index.json`]: "{}" });
    await expect(t.go({ id: "tyndale" })).rejects.toThrow("ForbiddenWrite");
  });
  it("remembers an interrupted import", () => {
    expect(parsePending({ dictionary: "abd" })).toEqual({ dictionary: "abd" });
    expect(parsePending({ dictionary: "../x" })).toBeNull();
  });
  it("uses the same PDF reader as the uv method", () => {
    const pinned = /^pypdf==(\S+)[\s\S]*?(?=^\S+==)|^pypdf==(\S+)[\s\S]*$/m.exec(readFileSync("tools/requirements.txt", "utf8"))![0];
    expect(PYPDF.name).toContain(/pypdf==(\S+)/.exec(pinned)![1]);
    expect(pinned).toContain(PYPDF.sha256);
  });
});

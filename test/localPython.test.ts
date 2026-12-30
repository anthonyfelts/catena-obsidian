import * as child from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { neededAssets } from "../src/jobs/bibleJob";
import { findUv, LocalPythonError, localRunner, type Node, uvCandidates } from "../src/jobs/localPython";
import { Cancelled } from "../src/jobs/runner";
import { bytes } from "./stubs/memImportIO";

let root: string;
let node: Node;
beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "catena-test-")));
  await fs.mkdir(path.join(root, "tmp"));
  node = { fs, path, child, env: process.env, platform: process.platform, os: { ...os, tmpdir: () => path.join(root, "tmp"), homedir: () => root } };
});
afterEach(() => fs.rm(root, { recursive: true, force: true }));

/** A stand-in for uv: `body` runs with `app` and `job`, the folders it was given. */
async function fakeUv(body: string): Promise<string> {
  const p = path.join(root, "uv");
  await fs.writeFile(p, `#!${process.execPath}
const fs = require("fs"), path = require("path"), args = process.argv.slice(2);
if (args[0] === "--version") { console.log("uv 1.2.3 (test)"); process.exit(0); }
const [app, job] = args.slice(-2);
const send = (m) => console.log(JSON.stringify(m));
${body}`, { mode: 0o755 });
  return p;
}
const importer = { files: { "job.py": "# job" }, requirements: "lxml==1" };
const run = (uv: string, opts: Parameters<ReturnType<typeof localRunner>>[1] = {}) =>
  localRunner(node, () => findUv(node, uv), importer)({ files: new Map([["vault/a/b.md", bytes("old")]]), commands: [{ argv: ["x"] }] }, opts);
const leftOver = () => fs.readdir(path.join(root, "tmp"));

describe.skipIf(process.platform === "win32")("localRunner", () => {
  it("gives uv the staged files and returns what changed, leaving nothing behind", async () => {
    const uv = await fakeUv(`
      const ok = fs.readFileSync(path.join(job, "vault/a/b.md"), "utf8") === "old" && fs.existsSync(path.join(app, "catena_tools/job.py")) && fs.existsSync(path.join(app, "requirements.txt"));
      const c = JSON.parse(fs.readFileSync(path.join(job, "commands.json"), "utf8"));
      fs.writeFileSync(path.join(job, "vault/a/b.md"), "new " + ok + c[0].argv[0]);
      console.log("noise"); send({ type: "progress", step: "Reading", done: 1, total: 2 });
      send({ type: "done", result: { ok: true, steps: [], written: ["a/b.md"], deleted: [] } });`);
    const onProgress = vi.fn();
    const out = await run(uv, { onProgress });
    expect(new TextDecoder().decode(out.files.get("a/b.md"))).toBe("new truex");
    expect(onProgress).toHaveBeenCalledWith("Reading", 1, 2);
    expect(await leftOver()).toEqual([]);
  });
  it("explains why uv failed", async () => {
    const e = await run(await fakeUv(`console.error("error: no network"); process.exitCode = 2;`)).catch((x) => x);
    expect(e).toBeInstanceOf(LocalPythonError);
    expect(e.message).toContain("no network");
    expect(await leftOver()).toEqual([]);
    await expect(run(path.join(root, "missing"))).rejects.toBeInstanceOf(LocalPythonError);
  });
  it("an importer error is a result, not a uv failure", async () => {
    const uv = await fakeUv(`send({ type: "done", result: { ok: false, error: "bad book", steps: [], written: [], deleted: [] } });`);
    expect((await run(uv)).result.error).toBe("bad book");
  });
  it("Cancel stops the program and deletes its files", async () => {
    const abort = new AbortController();
    const uv = await fakeUv(`fs.writeFileSync(${JSON.stringify(path.join(root, "pid"))}, String(process.pid)); send({ type: "progress", step: "go", done: 0, total: 0 }); setInterval(() => {}, 1000);`);
    const p = run(uv, { signal: abort.signal, onProgress: (s) => { if (s === "go") abort.abort(); } });
    await expect(p).rejects.toBeInstanceOf(Cancelled);
    const pid = Number(await fs.readFile(path.join(root, "pid"), "utf8"));
    expect(() => process.kill(pid, 0)).toThrow();
    expect(await leftOver()).toEqual([]);
  });
  it("finds uv in the usual place, and tries only the path that was entered", async () => {
    await fakeUv("");
    await fs.mkdir(path.join(root, ".local/bin"), { recursive: true });
    await fs.rename(path.join(root, "uv"), path.join(root, ".local/bin/uv"));
    expect(await findUv(node)).toEqual({ path: path.join(root, ".local/bin/uv"), version: "1.2.3" });
    expect(await findUv(node, path.join(root, "nope"))).toBeNull();
    expect(await findUv(node, process.execPath)).toBeNull(); // a program, but not uv
  });
});

it("looks in Windows' places on Windows", () => {
  const c = uvCandidates({ path: path.win32, os: { ...os, homedir: () => "C:\\Users\\a" }, env: { LOCALAPPDATA: "C:\\Users\\a\\AppData\\Local", Path: "D:\\tools;rel" }, platform: "win32" });
  expect(c).toContain("C:\\Users\\a\\.local\\bin\\uv.exe");
  expect(c).toContain("D:\\tools\\uv.exe");
  expect(c.every((p) => path.win32.isAbsolute(p))).toBe(true);
});

it("only the built-in method downloads Python into the plugin", () => {
  expect(neededAssets("bsb", false, false).map((a) => a.name)).toEqual(["bsb.epub"]);
  expect(neededAssets("bsb", false, true).length).toBeGreaterThan(1);
});

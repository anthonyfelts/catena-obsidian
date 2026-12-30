/** Background worker: runs one importer job in Pyodide on the files it is given. It has no access to
 * the vault or the network, and is stopped after the job. */
import "./hideNode";
import { loadPyodide } from "pyodide";
import createPyodideModule from "pyodide/pyodide.asm.mjs";
import { info } from "pyodide/pyodide-lock.json";
import type { FromWorker, ToWorker } from "./runner";

type FS = {
  mkdirTree(p: string): void;
  writeFile(p: string, data: Uint8Array | string): void;
  readFile(p: string): Uint8Array;
};

const post = (m: FromWorker, transfer: Transferable[] = []) =>
  (self as unknown as { postMessage(m: unknown, t: Transferable[]): void }).postMessage(m, transfer);

const PROGRESS_MS = 50;

self.onmessage = async ({ data }: MessageEvent<ToWorker>) => {
  try {
    const { runtime, wheels, importer, files, commands } = data;
    self.fetch = async (url) => {
      const name = String((url as Request).url ?? url).split("/").pop() ?? "";
      const bytes = runtime[name];
      if (!bytes) throw new Error(`not available offline: ${name}`);
      return new Response(bytes, { headers: { "content-type": name.endsWith(".wasm") ? "application/wasm" : "application/octet-stream" } });
    };
    const py = await loadPyodide({
      indexURL: "https://catena.invalid/",
      createPyodideModule,
      lockFileContents: { info, packages: {} },
      stdout: () => {},
      stderr: () => {},
    } as unknown as Parameters<typeof loadPyodide>[0]);
    const fs = py.FS as unknown as FS;
    fs.mkdirTree("/importer");
    // not the default folder: that is the current one, which the job changes
    for (const w of wheels) py.unpackArchive(w, "whl", { extractDir: "/importer" });

    const put = (path: string, content: Uint8Array | string) => {
      fs.mkdirTree(path.slice(0, path.lastIndexOf("/")));
      fs.writeFile(path, content);
    };
    for (const [name, text] of Object.entries(importer)) put(`/importer/catena_tools/${name}`, text);
    fs.mkdirTree("/job/vault");
    for (const [path, bytes] of files) put(`/job/${path}`, new Uint8Array(bytes));
    files.length = 0;

    let last = 0;
    py.globals.set("_report", (step: string, done: number, total: number) => {
      const now = Date.now();
      if (done < total && now - last < PROGRESS_MS) return;
      last = now;
      post({ type: "progress", step, done, total });
    });
    py.globals.set("_commands", JSON.stringify(commands));
    const json = (await py.runPythonAsync(
      "import json, sys\nsys.path.insert(0, '/importer')\nfrom catena_tools import job\n" +
      "json.dumps(job.run('/job', json.loads(_commands), _report))",
    )) as string;
    const result = JSON.parse(json);
    const out: [string, ArrayBuffer][] = result.written.map((p: string) => [p, fs.readFile(`/job/vault/${p}`).slice().buffer]);
    post({ type: "done", result, files: out }, out.map((f) => f[1]));
  } catch (e) {
    post({ type: "error", message: String((e as Error)?.message ?? e) });
  }
};

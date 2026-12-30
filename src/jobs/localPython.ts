/** *Import method: Python on this computer*: runs the same importer with uv (https://docs.astral.sh/uv/),
 * which supplies its own Python and the pinned packages. Desktop only. */
import type { ChildProcess } from "node:child_process";
import { Cancelled, throwIfCancelled, type FromWorker, type JobResult, type RunImporter } from "./runner";

/** Node's modules, passed in: they don't exist on mobile. */
export type Node = {
  fs: typeof import("node:fs/promises");
  path: typeof import("node:path");
  os: typeof import("node:os");
  child: typeof import("node:child_process");
  env: Record<string, string | undefined>;
  platform: string;
};
export type Uv = { path: string; version: string };
export type Importer = { files: Record<string, string>; requirements: string };

/** uv is missing or could not run the importer; not an error of the importer itself. */
export class LocalPythonError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LocalPythonError";
  }
}

/** Where uv's installers put it: apps opened from the Dock don't get the terminal's PATH. */
export function uvCandidates({ path, os, env, platform }: Pick<Node, "path" | "os" | "env" | "platform">): string[] {
  const home = os.homedir();
  const win = platform === "win32";
  const exe = win ? "uv.exe" : "uv";
  const onPath = (env.PATH ?? env.Path ?? "").split(path.delimiter).filter((d) => path.isAbsolute(d)).map((d) => path.join(d, exe));
  const usual = win
    ? [path.join(home, ".local", "bin", exe), ...(env.LOCALAPPDATA ? [path.join(env.LOCALAPPDATA, "Microsoft", "WinGet", "Links", exe)] : []), path.join(home, "scoop", "shims", exe)]
    : [path.join(home, ".local/bin/uv"), path.join(home, ".cargo/bin/uv"), "/opt/homebrew/bin/uv", "/usr/local/bin/uv", "/home/linuxbrew/.linuxbrew/bin/uv"];
  return [...new Set([...usual, ...onPath])];
}

/** The uv to use. A path the user entered is the only one tried. */
export async function findUv(node: Node, entered = ""): Promise<Uv | null> {
  for (const path of entered ? [entered] : uvCandidates(node)) {
    if (!node.path.isAbsolute(path) || !(await node.fs.stat(path).then((s) => s.isFile(), () => false))) continue;
    const out = await new Promise<string>((resolve) => {
      node.child.execFile(path, ["--version"], { timeout: 10_000, windowsHide: true }, (e, stdout) => resolve(e ? "" : String(stdout)));
    });
    const version = /^uv (\d\S*)/.exec(out)?.[1];
    if (version) return { path, version };
  }
  return null;
}

const START = "import sys; sys.path.insert(0, sys.argv[1]); from catena_tools.run_job import main; main(sys.argv[2])";
const PARALLEL = 32;

export function localRunner(node: Node, uv: () => Promise<Uv | null>, importer: Importer): RunImporter {
  const { fs, path } = node;
  const writeAll = async (files: [string, string | Uint8Array][]) => {
    for (const d of new Set(files.map(([p]) => path.dirname(p)))) await fs.mkdir(d, { recursive: true });
    for (let i = 0; i < files.length; i += PARALLEL) await Promise.all(files.slice(i, i + PARALLEL).map(([p, data]) => fs.writeFile(p, data)));
  };
  return async ({ files, commands }, { onProgress, signal }) => {
    throwIfCancelled(signal);
    const found = await uv();
    if (!found) throw new LocalPythonError("Catena could not find uv on this computer.");
    // readable only by this user; the real path, so the importer sees the same one
    // one folder for everything: run_job.py deletes it when Obsidian quits
    const dir = await fs.realpath(await fs.mkdtemp(path.join(node.os.tmpdir(), "catena-")));
    try {
      const app = path.join(dir, "app");
      await fs.mkdir(path.join(dir, "vault"), { recursive: true });
      await writeAll([
        ...Object.entries(importer.files).map(([n, text]): [string, string] => [path.join(app, "catena_tools", n), text]),
        [path.join(app, "requirements.txt"), importer.requirements],
        [path.join(dir, "commands.json"), JSON.stringify(commands)],
        ...[...files].map(([p, data]): [string, Uint8Array] => [path.join(dir, p), new Uint8Array(data)]),
      ]);
      throwIfCancelled(signal);
      onProgress?.("Starting Python (the first time, uv downloads it)", 0, 0);
      const child = node.child.spawn(found.path, [
        "run", "--no-project", "--no-config", "--isolated", "--managed-python", "--python", "3.12",
        "--with-requirements", path.join(app, "requirements.txt"), "python", "-I", "-c", START, app, dir,
      ], { cwd: dir, env: node.env as NodeJS.ProcessEnv, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
      const result = await finished(child, onProgress, signal);
      const out = new Map<string, Uint8Array>();
      for (let i = 0; i < result.written.length; i += PARALLEL) {
        await Promise.all(result.written.slice(i, i + PARALLEL).map(async (p) => out.set(p, new Uint8Array(await fs.readFile(path.join(dir, "vault", p))))));
      }
      throwIfCancelled(signal);
      return { result, files: new Map(result.written.map((p) => [p, out.get(p)!])) };
    } finally {
      await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch((e) => console.error("Catena: could not delete", dir, e));
    }
  };
}

/** Resolves once the program has ended, so its folder can be deleted. */
function finished(child: ChildProcess, onProgress: Parameters<RunImporter>[1]["onProgress"], signal?: AbortSignal): Promise<JobResult> {
  return new Promise((resolve, reject) => {
    let result: JobResult | null = null;
    let line = "";
    let errors = "";
    const stop = () => {
      child.stdin?.destroy(); // the importer ends when this closes, uv when it is told to
      child.kill();
    };
    signal?.addEventListener("abort", stop, { once: true });
    if (signal?.aborted) stop();
    child.stdin?.on("error", () => {});
    child.stdout?.setEncoding("utf8").on("data", (s: string) => {
      const lines = (line + s).split("\n");
      line = lines.pop() ?? "";
      for (const l of lines) {
        let m: FromWorker;
        try {
          m = JSON.parse(l) as FromWorker;
        } catch {
          continue;
        }
        if (m.type === "progress") onProgress?.(m.step, m.done, m.total);
        else if (m.type === "done") result = m.result;
      }
    });
    child.stderr?.setEncoding("utf8").on("data", (s: string) => { errors = (errors + s).slice(-4000); });
    const end = (why: string) => {
      signal?.removeEventListener("abort", stop);
      if (signal?.aborted) reject(new Cancelled());
      else if (result) resolve(result);
      else reject(new LocalPythonError(why));
    };
    child.on("error", (e) => end(`uv could not start (${e.message})`));
    child.on("close", (code) => {
      if (errors) console.warn("Catena: uv:", errors);
      const last = errors.trim().split("\n").filter((l) => l.trim()).slice(-3).join(" ").trim();
      end(`uv could not run the importer${last ? `: ${last}` : ` (code ${code})`}`);
    });
  });
}

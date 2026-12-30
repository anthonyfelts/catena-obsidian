/** Runs the Python importer on staged files, in a background worker. */

export type Command = { argv: string[]; optional?: boolean };
export type StepResult = { argv: string[]; code: number; output: string; error?: string };
export type JobResult = { ok: boolean; steps: StepResult[]; written: string[]; deleted: string[]; error?: string };
/** Staged files by path inside the job folder: `vault/…` mirrors the vault, `input/…` is anything else. */
export type JobInput = { files: Map<string, ArrayBuffer>; commands: Command[] };
export type JobOutput = { result: JobResult; files: Map<string, Uint8Array> };
export type Progress = (step: string, done: number, total: number) => void;
export type RunImporter = (input: JobInput, opts: { /** Only for the built-in method. */ runtime?: Runtime; onProgress?: Progress; signal?: AbortSignal }) => Promise<JobOutput>;

export type Runtime = {
  /** Pyodide's data files by name. */
  files: Record<string, ArrayBuffer>;
  wheels: ArrayBuffer[];
};

export type ToWorker = {
  runtime: Record<string, ArrayBuffer>;
  wheels: ArrayBuffer[];
  importer: Record<string, string>;
  files: [string, ArrayBuffer][];
  commands: Command[];
};
export type FromWorker =
  | { type: "progress"; step: string; done: number; total: number }
  | { type: "done"; result: JobResult; files: [string, ArrayBuffer][] }
  | { type: "error"; message: string };

export class Cancelled extends Error {
  constructor() {
    super("Cancelled");
    this.name = "Cancelled";
  }
}

export function throwIfCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw new Cancelled();
}

/** Rejects with Cancelled as soon as `signal` aborts, even if `p` never settles. */
export function orCancelled<T>(p: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return p;
  throwIfCancelled(signal);
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(new Cancelled());
    signal.addEventListener("abort", stop, { once: true });
    p.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

/** `makeWorker` returns a fresh worker; it is always terminated when the job ends or is cancelled. */
export function workerRunner(makeWorker: () => Worker, importer: Record<string, string>): RunImporter {
  return async (input, { runtime, onProgress, signal }) => {
    throwIfCancelled(signal);
    if (!runtime) throw new Error("the Python runtime was not downloaded");
    const worker = makeWorker();
    try {
      return await orCancelled(new Promise<JobOutput>((resolve, reject) => {
        worker.onerror = (e) => reject(new Error(`the importer could not start (${e.message || "unknown error"})`));
        worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
          if (data.type === "progress") onProgress?.(data.step, data.done, data.total);
          else if (data.type === "error") reject(new Error(data.message));
          else resolve({ result: data.result, files: new Map(data.files.map(([p, b]) => [p, new Uint8Array(b)])) });
        };
        const files = [...input.files];
        const message: ToWorker = { runtime: runtime.files, wheels: runtime.wheels, importer, files, commands: input.commands };
        worker.postMessage(message, [...new Set([...Object.values(runtime.files), ...runtime.wheels, ...files.map((f) => f[1])])]);
      }), signal);
    } finally {
      worker.terminate();
    }
  };
}

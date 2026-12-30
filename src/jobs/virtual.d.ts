declare module "virtual:catena-worker" {
  /** Bundled source of src/jobs/worker.ts, including Pyodide's own JavaScript. */
  const code: string;
  export default code;
}
declare module "virtual:catena-importer" {
  /** The Python importer from tools/catena_tools, by file name. */
  const importer: { version: string; files: Record<string, string> };
  export default importer;
}
declare module "pyodide/pyodide.asm.mjs" {
  const createPyodideModule: (settings: unknown) => Promise<unknown>;
  export default createPyodideModule;
}

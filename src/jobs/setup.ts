/** Wires the import jobs to Obsidian. */
import { MarkdownView, type App, normalizePath, Platform, requestUrl } from "obsidian";
import workerCode from "virtual:catena-worker";
import importer from "virtual:catena-importer";
import type CatenaPlugin from "../main";
import { Downloads, type DownloadFiles } from "./downloads";
import { ImportWriter } from "./importWriter";
import { workerRunner } from "./runner";
import { findUv, localRunner, type Node, type Uv } from "./localPython";
import type { Deps } from "./bibleJob";

export const IMPORTER_VERSION: string = importer.version;

function makeWorker(): Worker {
  const url = URL.createObjectURL(new Blob([workerCode], { type: "text/javascript" }));
  const w = new Worker(url, { type: "module", name: "catena-importer" });
  const terminate = w.terminate.bind(w);
  w.terminate = () => {
    terminate();
    URL.revokeObjectURL(url);
  };
  return w;
}

export function downloadsOf(plugin: CatenaPlugin): Downloads {
  const { adapter, configDir } = plugin.app.vault;
  const files: DownloadFiles = {
    exists: (p) => adapter.exists(p),
    readBinary: (p) => adapter.readBinary(p),
    writeBinary: (p, d) => adapter.writeBinary(p, d),
    mkdir: (p) => adapter.mkdir(p),
    remove: (p) => adapter.remove(p),
    rename: (a, b) => adapter.rename(a, b),
  };
  const dir = normalizePath(`${plugin.manifest.dir ?? `${configDir}/plugins/${plugin.manifest.id}`}/downloads`);
  return new Downloads(files, dir, async (url) => {
    const r = await requestUrl({ url, throw: false });
    return { status: r.status, body: r.arrayBuffer };
  });
}

/** Save what open editors still hold for `path`. */
export async function flushEditors(app: App, path: string): Promise<void> {
  for (const leaf of app.workspace.getLeavesOfType("markdown")) {
    if (leaf.view instanceof MarkdownView && leaf.view.file?.path === path) await leaf.view.save();
  }
}

// ---- import method ----------------------------------------------------------------------------

export type ImportMethod = "builtin" | "uv";
const METHOD_KEY = "catena-import-method";
const UV_KEY = "catena-uv-path";

/** Kept on this computer, not in the vault: a synced vault may be open where uv is elsewhere or missing. */
export const importMethod = (app: App): ImportMethod => (app.loadLocalStorage(METHOD_KEY) === "uv" ? "uv" : "builtin");
export const setImportMethod = (app: App, m: ImportMethod): void => app.saveLocalStorage(METHOD_KEY, m === "uv" ? m : null);
export function uvPath(app: App): string {
  const p: unknown = app.loadLocalStorage(UV_KEY);
  return typeof p === "string" ? p : "";
}
export const setUvPath = (app: App, path: string): void => app.saveLocalStorage(UV_KEY, path.trim() || null);

function node(): Node {
  /* eslint-disable @typescript-eslint/no-require-imports */
  return { fs: require("fs/promises"), path: require("path"), os: require("os"), child: require("child_process"), env: process.env, platform: process.platform };
}

export const installedUv = (app: App): Promise<Uv | null> => findUv(node(), uvPath(app));

export function jobDeps(plugin: CatenaPlugin): Deps {
  const builtIn = importMethod(plugin.app) === "builtin";
  return {
    builtIn,
    io: plugin.io,
    writer: new ImportWriter(plugin.io, { flush: (path) => flushEditors(plugin.app, path) }),
    downloads: downloadsOf(plugin),
    run: builtIn ? workerRunner(makeWorker, importer.files) : localRunner(node(), () => installedUv(plugin.app), importer),
    savePending: async (p) => {
      plugin.pendingImport = p;
      await plugin.savePluginData();
    },
  };
}

/** True when this vault has no default Bible yet. */
export async function needsSetup(plugin: CatenaPlugin): Promise<boolean> {
  if (!Platform.isDesktopApp) return false;
  try {
    return !(await plugin.store.settings()).default_translation;
  } catch {
    return !(await plugin.io.exists("_system/settings.json")); // unreadable is not the same as new
  }
}

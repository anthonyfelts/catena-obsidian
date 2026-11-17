/** Production VaultIO on top of Obsidian's vault (indexed files) and adapter (everything else). */
import { App, normalizePath, TFile } from "obsidian";
import type { VaultIO } from "./core/store";

export function obsidianIO(app: App): VaultIO {
  const { vault } = app;
  const { adapter } = vault;
  const n = (p: string) => normalizePath(p);
  const file = (p: string): TFile | null => vault.getFileByPath(n(p));

  return {
    async read(path) {
      const f = file(path);
      return f ? vault.read(f) : adapter.read(n(path));
    },
    readBinary(path) {
      return adapter.readBinary(n(path));
    },
    exists(path) {
      return adapter.exists(n(path));
    },
    async list(dir) {
      const d = n(dir);
      if (!(await adapter.exists(d))) return [];
      const { files, folders } = await adapter.list(d);
      return [...folders, ...files];
    },
    async write(path, data) {
      const f = file(path);
      if (f) await vault.modify(f, data);
      else await vault.create(n(path), data);
    },
    async rename(a, b) {
      const f = vault.getAbstractFileByPath(n(a));
      if (f) await vault.rename(f, n(b));
      else await adapter.rename(n(a), n(b));
    },
    async remove(path) {
      const f = vault.getAbstractFileByPath(n(path));
      if (f) await vault.delete(f);
      else await adapter.remove(n(path));
    },
    async mkdir(dir) {
      const d = n(dir);
      if (await adapter.exists(d)) return;
      try {
        await vault.createFolder(d);
      } catch (e) {
        // createFolder throws when the folder already exists (e.g. created concurrently)
        if (!(await adapter.exists(d))) throw e;
      }
    },
    process(path, fn) {
      const f = file(path);
      // non-indexed paths fall back to the adapter's atomic read-modify-write
      return f ? vault.process(f, fn) : adapter.process(n(path), fn);
    },
  };
}

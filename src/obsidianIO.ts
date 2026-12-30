/** Production VaultIO on top of Obsidian's vault (indexed files) and adapter (everything else). */
import { App, normalizePath, TFile } from "obsidian";
import type { ImportIO } from "./jobs/importWriter";

export function obsidianIO(app: App): ImportIO {
  const { vault } = app;
  const { adapter } = vault;
  const n = (p: string) => normalizePath(p);
  const file = (p: string): TFile | null => vault.getFileByPath(n(p));
  /** Only `_system/**` may be reached through the adapter; elsewhere the vault index is authoritative. */
  const systemPath = (p: string, op: string): string => {
    const q = n(p);
    if (!q.startsWith("_system/")) throw new Error(`Catena: ${op} ${q}: not an indexed vault file`);
    return q;
  };

  return {
    async read(path) {
      const f = file(path);
      return f ? vault.read(f) : adapter.read(systemPath(path, "read"));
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
      else if (n(path).startsWith("_system/") && (await adapter.exists(n(path)))) await adapter.write(n(path), data);
      else await vault.create(n(path), data);
    },
    async createBinary(path, data) {
      await vault.createBinary(n(path), data);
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
    async trash(path) {
      const f = file(path);
      if (!f) throw new Error(`Catena: trash ${n(path)}: not an indexed vault file`);
      // not fileManager.trashFile: with "Deleted files: permanently delete" it would skip the trash
      const option = (vault as unknown as { getConfig?: (key: string) => unknown }).getConfig?.("trashOption");
      await vault.trash(f, option !== "local");
    },
    async trashPath(path) {
      const f = vault.getAbstractFileByPath(n(path));
      const option = (vault as unknown as { getConfig?: (key: string) => unknown }).getConfig?.("trashOption");
      if (f) return vault.trash(f, option !== "local");
      if (option === "local" || !(await adapter.trashSystem(n(path)))) await adapter.trashLocal(n(path));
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
      return f ? vault.process(f, fn) : adapter.process(systemPath(path, "process"), fn);
    },
  };
}

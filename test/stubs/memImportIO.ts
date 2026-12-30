import type { ImportIO } from "../../src/jobs/importWriter";

export const bytes = (s: string): ArrayBuffer => new TextEncoder().encode(s).slice().buffer;

/** In-memory vault; `log` lists changed paths in order, `failOn` makes one path fail. */
export function memImportIO(init: Record<string, string> = {}) {
  const files = new Map<string, ArrayBuffer>(Object.entries(init).map(([k, v]) => [k, bytes(v)]));
  const need = (p: string) => {
    const b = files.get(p);
    if (!b) throw new Error(`ENOENT ${p}`);
    return b;
  };
  const text = (p: string) => new TextDecoder("utf-8", { ignoreBOM: true }).decode(need(p));
  const changed = (p: string) => {
    if (io.failOn === p) throw new Error("disk full");
    io.log.push(p);
  };
  const io = {
    files, text, log: [] as string[], failOn: "",
    set: (p: string, s: string) => { files.set(p, bytes(s)); },
    read: async (p: string) => text(p),
    readBinary: async (p: string) => need(p).slice(0),
    exists: async (p: string) => files.has(p) || [...files.keys()].some((k) => k.startsWith(`${p}/`)),
    list: async (d: string) => [...new Set([...files.keys()].filter((k) => k.startsWith(`${d}/`)).map((k) => `${d}/${k.slice(d.length + 1).split("/")[0]}`))],
    write: async (p: string, s: string) => { changed(p); files.set(p, bytes(s)); },
    createBinary: async (p: string, b: ArrayBuffer) => {
      if (files.has(p)) throw new Error("exists");
      changed(p);
      files.set(p, b);
    },
    rename: async (a: string, b: string) => { const d = need(a); changed(b); files.delete(a); files.set(b, d); },
    remove: async (p: string) => { need(p); files.delete(p); },
    trash: async (p: string) => { files.delete(p); },
    /** Paths moved to the trash, in order. */
    trashed: [] as string[],
    trashPath: async (p: string) => {
      const hit = [...files.keys()].filter((k) => k === p || k.startsWith(`${p}/`));
      if (!hit.length) throw new Error(`ENOENT ${p}`);
      if (io.failOn === p) throw new Error("disk full");
      hit.forEach((k) => files.delete(k));
      io.trashed.push(p);
    },
    mkdir: async () => {},
    process: async (p: string, fn: (s: string) => string) => { const n = fn(text(p)); changed(p); files.set(p, bytes(n)); return n; },
  };
  return io satisfies ImportIO & Record<string, unknown>;
}

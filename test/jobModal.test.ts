import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ hooks: null as any, settle: null as any }));
vi.mock("obsidian", () => {
  const el = (): any => {
    const e: any = { children: [] as any[], ownerDocument: { defaultView: { addEventListener: vi.fn(), removeEventListener: vi.fn() } } };
    for (const m of ["setText", "empty", "addClass", "removeAttribute", "hide"]) e[m] = () => {};
    e.createEl = e.createDiv = e.createSpan = (_: unknown, o?: any) => { const c = el(); c.text = o?.text; e.children.push(c); return c; };
    return e;
  };
  return {
    ItemView: class {}, Notice: class {},
    MarkdownView: class {},
    Platform: {},
    normalizePath: (p: string) => p,
    /** Like Obsidian's: it has its own `isOpen`, cleared before onClose. */
    Modal: class {
      isOpen = false;
      titleEl = el(); contentEl = el(); modalEl = el();
      constructor(public app: unknown) {}
      open() { this.isOpen = true; (this as any).onOpen(); }
      close() { if (!this.isOpen) return; this.isOpen = false; (this as any).onClose(); }
    },
  };
});
vi.mock("../src/jobs/setup", () => ({ jobDeps: () => ({}), setImportMethod: vi.fn() }));
vi.mock("../src/ui/bibleNav", () => ({ openVerse: vi.fn() }));
vi.mock("../src/ui/ReaderView", () => ({ openReader: vi.fn() }));
vi.mock("../src/jobs/bookJob", () => ({
  IsBible: class extends Error {},
  runBookJob: (_d: unknown, _p: unknown, hooks: unknown) => { h.hooks = hooks; return new Promise((resolve, reject) => { h.settle = { resolve, reject }; }); },
}));

import { Cancelled } from "../src/jobs/runner";
import { JobModal } from "../src/ui/JobModal";

class TestModal extends JobModal {
  protected begin(): void { void this.startBook({ id: "a", name: "A", kind: { type: "other" }, data: new ArrayBuffer(0) }); }
  protected showForm(): void {}
}
let plugin: any;
let onDone: ReturnType<typeof vi.fn>;
let modal: TestModal;
beforeEach(() => {
  plugin = { importRunning: false, pendingImport: null, booksChanged: vi.fn() };
  onDone = vi.fn();
  modal = new TestModal({} as any, plugin, onDone as any);
  modal.open();
});

it("closing the window cancels the import and tells the caller", async () => {
  expect(plugin.importRunning).toBe(true);
  modal.close();
  expect(h.hooks.signal.aborted).toBe(true);
  expect(onDone).toHaveBeenCalledTimes(1);
  h.settle.reject(new Cancelled());
  await vi.waitFor(() => expect(plugin.importRunning).toBe(false));
  expect(plugin.booksChanged).not.toHaveBeenCalled();
});

it("closing it while the vault is being written lets the writing finish", async () => {
  h.hooks.writing();
  modal.close();
  expect(h.hooks.signal.aborted).toBe(false);
  h.settle.resolve({ refs: 0, sections: 0 });
  await vi.waitFor(() => expect(plugin.booksChanged).toHaveBeenCalled());
});

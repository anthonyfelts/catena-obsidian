/**
 * "Import from Kindle": KOReader highlights -> highlight notes (desktop only).
 *
 * The Kindle is read with Node `fs.promises.readdir` / `stat` / `readFile` only; nothing on it is
 * ever opened for writing. All vault writes go through SafeWriter (see core/koreader.ts).
 */
import { App, Modal, Notice, Platform } from "obsidian";
import type CatenaPlugin from "../main";
import { runKoreaderImport, type ImportReport, type KindleDirent, type KindleFS, type KindleStat } from "../core/koreader";

type NodeFsPromises = {
  stat(p: string): Promise<{ isFile(): boolean; isDirectory(): boolean; size: number; mtimeMs: number }>;
  readdir(p: string, o: { withFileTypes: true }): Promise<{ name: string; isFile(): boolean; isDirectory(): boolean; isSymbolicLink(): boolean }[]>;
  readFile(p: string): Promise<Uint8Array>;
};

/** Read-only Kindle access through Node's fs (desktop only). */
export function nodeKindleFS(): KindleFS {
  if (!Platform.isDesktopApp) throw new Error("Kindle access needs the desktop app");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fsp = (require("fs") as { promises: NodeFsPromises }).promises;
  return {
    async stat(p): Promise<KindleStat | null> {
      try {
        const s = await fsp.stat(p);
        return { isFile: s.isFile(), isDirectory: s.isDirectory(), size: s.size, mtimeMs: s.mtimeMs };
      } catch {
        return null;
      }
    },
    async readdir(p): Promise<KindleDirent[]> {
      const es = await fsp.readdir(p, { withFileTypes: true });
      return es.map((e) => ({ name: e.name, isFile: e.isFile(), isDirectory: e.isDirectory(), isSymbolicLink: e.isSymbolicLink() }));
    },
    async readFile(p): Promise<Uint8Array> {
      const b = await fsp.readFile(p);
      return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
    },
  };
}

let running = false;

export async function importKoreader(plugin: CatenaPlugin, kindleRoot: string): Promise<ImportReport | null> {
  if (!Platform.isDesktopApp) {
    new Notice("Catena: Import from Kindle is available in the desktop app only.");
    return null;
  }
  if (running) {
    new Notice("Catena: a Kindle import is already running.");
    return null;
  }
  running = true;
  const notice = new Notice("Catena: importing from Kindle…", 0);
  const cacheBefore = JSON.stringify(plugin.kindleFingerprints);
  try {
    const report = await runKoreaderImport({
      kindle: nodeKindleFS(),
      io: plugin.io,
      store: plugin.store,
      writer: plugin.writer,
      index: plugin.highlights,
      fingerprints: plugin.kindleFingerprints,
      dismissed: plugin.dismissedKindle,
      parseXhtml: (xml) => new DOMParser().parseFromString(xml, "application/xhtml+xml"),
    }, kindleRoot);
    if (JSON.stringify(plugin.kindleFingerprints) !== cacheBefore) await plugin.savePluginData().catch(console.error);
    notice.hide();
    if (report.errors.length === 1 && report.errors[0] === `Kindle not found at ${kindleRoot}`) {
      new Notice(`Catena: Kindle not found at ${kindleRoot}`);
      return report;
    }
    new KoreaderReportModal(plugin.app, report).open();
    return report;
  } finally {
    notice.hide();
    running = false;
  }
}

export class KoreaderReportModal extends Modal {
  constructor(app: App, private report: ImportReport) {
    super(app);
  }

  onOpen(): void {
    const r = this.report;
    const { contentEl } = this;
    contentEl.empty();
    this.setTitle("Import from Kindle");
    const rows: [string, number][] = [
      ["KOReader sidecars", r.sidecars],
      ["Matched to a book", r.matched],
      ["Highlights created", r.created],
      ["Highlights updated", r.updated],
      ["Marked deleted on Kindle", r.deletedFlagged],
      ["Skipped (deleted in Obsidian)", r.skippedDeleted],
      ["New highlights placed by quote (positions re-anchored in the reader)", r.quoteFallback],
    ];
    const table = contentEl.createEl("table", { cls: "catena-import-report" });
    for (const [label, n] of rows) {
      const tr = table.createEl("tr");
      tr.createEl("td", { text: label });
      tr.createEl("td", { text: String(n) });
    }
    const list = (title: string, items: string[]) => {
      if (!items.length) return;
      contentEl.createEl("h4", { text: title });
      const ul = contentEl.createEl("ul");
      for (const it of items) ul.createEl("li", { text: it });
    };
    list("Books not matched (not imported in the vault, or a different edition)", r.unmatched);
    list("Errors", r.errors);
    list("Warnings", r.warnings);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

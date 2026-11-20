/** "Verify sources" command (read-only) and the Highlights Bases view. */
import { Modal, Notice, Platform, type App } from "obsidian";
import type CatenaPlugin from "../main";
import { formatReport, verifyVault, type VerifyResult } from "../core/verify";

/**
 * Minimal Bases view (Obsidian 1.9+ `.base` YAML): a global `filters` block and one table view whose
 * `order` lists the columns. Bare names are note properties (frontmatter); `file.inFolder()` is a
 * file function. Created only if absent, never overwritten.
 */
export const ALL_HIGHLIGHTS_BASE_TEXT = `filters:
  and:
    - file.inFolder("Highlights")
    - type == "highlight"
views:
  - type: table
    name: All highlights
    order:
      - book
      - color
      - origin
      - created
      - status
`;

type NodeFsPromises = { readFile(p: string): Promise<Uint8Array> };

/** Read-only absolute-path reader (desktop only). */
export function nodeReadExternal(): (abs: string) => Promise<ArrayBuffer> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fsp = (require("fs") as { promises: NodeFsPromises }).promises;
  return async (abs) => {
    const b = await fsp.readFile(abs);
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  };
}

/** Vault root's parent directory (desktop only); null when unavailable. */
export function projectRootOf(app: App): string | null {
  const base = (app.vault.adapter as { basePath?: string }).basePath;
  if (!base) return null;
  const i = base.replace(/[\\/]+$/, "").search(/[\\/][^\\/]*$/);
  return i > 0 ? base.slice(0, i) : null;
}

export class VerifyModal extends Modal {
  constructor(app: App, private result: VerifyResult, private note?: string) {
    super(app);
  }

  onOpen(): void {
    const { contentEl: el, result: r } = this;
    el.empty();
    this.titleEl.setText("Verify sources");
    const { sources, copies, regions } = r.checked;
    el.createEl("p", { text: `Checked ${sources} sources, ${copies} copies, ${regions} regions.` });
    if (this.note) el.createEl("p", { text: this.note, cls: "mod-warning" });
    el.createEl("p", {
      text: r.mismatches.length ? `${r.mismatches.length} mismatch(es).` : "All sources verified.",
      cls: r.mismatches.length ? "mod-warning" : "",
    });
    for (const m of r.mismatches) {
      const d = el.createEl("div", { cls: "catena-verify-item" });
      d.createEl("strong", { text: `${m.kind}: ${m.path}` });
      d.createEl("div", { text: `expected ${m.expected}` });
      d.createEl("div", { text: `actual ${m.actual ?? "(none)"}` });
    }
    for (const n of r.notes) {
      el.createEl("p", { text: `Note: ${n.path}: file bytes changed (metadata) but the book content is identical.` });
    }
    el.createEl("button", { text: "Copy report" }).onclick = () => {
      navigator.clipboard.writeText(formatReport(r)).then(
        () => new Notice("Catena: report copied."),
        () => new Notice("Catena: could not copy the report."),
      );
    };
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export async function runVerify(plugin: CatenaPlugin): Promise<void> {
  const root = Platform.isDesktopApp ? projectRootOf(plugin.app) : null;
  const result = await verifyVault(plugin.io, root ? { readExternal: nodeReadExternal(), projectRoot: root } : {});
  new VerifyModal(plugin.app, result, root ? undefined : "Source EPUBs were not checked (desktop app only).").open();
}

/** Create the All highlights view when absent. Callers only invoke it once highlights exist. */
export async function ensureHighlightsBase(plugin: CatenaPlugin): Promise<void> {
  await plugin.writer.createHighlightsBase(ALL_HIGHLIGHTS_BASE_TEXT);
}

/** Add BDAG from the user's own file, or Abbott-Smith. */
import { type App, Notice, Platform } from "obsidian";
import type CatenaPlugin from "../main";
import type { LexiconId } from "../core/greek";
import { JobModal } from "./JobModal";

class LexiconModal extends JobModal {
  private file: { name: string; data: ArrayBuffer } | null = null;

  constructor(app: App, plugin: CatenaPlugin, private id: LexiconId, onDone?: () => void) {
    super(app, plugin, onDone);
    this.hasForm = id === "bdag";
  }

  protected begin(): void {
    if (this.id === "bdag") this.showForm();
    else void this.startLexicon({ id: "abbott-smith" });
  }

  protected showForm(): void {
    const el = this.fresh("Add BDAG");
    const pick = el.createEl("button", { text: this.file?.name ?? "Choose your BDAG file…" });
    const input = el.createEl("input", { type: "file", attr: { accept: ".html,.htm" } });
    input.hide();
    pick.onclick = () => input.click();
    el.createEl("p", { cls: "setting-item-description", text: "BDAG is a paid lexicon, so Catena can't include it. This works with your own copy as one HTML file; PDF and EPUB files can't be read. It never leaves this computer." });
    const [, add] = this.buttons([
      { text: "Cancel", run: () => this.close() },
      { text: "Add", cta: true, run: () => { if (this.file) void this.startLexicon({ id: "bdag", data: this.file.data }); } },
    ]);
    add.disabled = !this.file;
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return;
      add.disabled = true;
      this.file = { name: f.name, data: await f.arrayBuffer() };
      pick.setText(f.name);
      add.disabled = false;
    };
  }
}

export function openAddLexicon(plugin: CatenaPlugin, id: LexiconId, onDone?: () => void): void {
  if (!Platform.isDesktopApp) return void new Notice("Catena: add lexicons on a computer.");
  if (plugin.importRunning) return void new Notice("Catena: another import is still running.");
  new LexiconModal(plugin.app, plugin, id, onDone).open();
}

/** Add the Anchor Bible Dictionary from the user's own PDF, or the Tyndale Open Bible Dictionary. */
import { type App, Notice, Platform } from "obsidian";
import type CatenaPlugin from "../main";
import { DICTIONARY_NAMES, type DictionaryId } from "../core/dictionary";
import { JobModal } from "./JobModal";

class DictionaryModal extends JobModal {
  private file: { name: string; data: ArrayBuffer } | null = null;

  constructor(app: App, plugin: CatenaPlugin, private id: DictionaryId, onDone?: () => void) {
    super(app, plugin, onDone);
    this.hasForm = id === "abd";
  }

  protected begin(): void {
    if (this.id === "abd") this.showForm();
    else void this.startDictionary({ id: "tyndale" });
  }

  protected showForm(): void {
    const el = this.fresh(`Add the ${DICTIONARY_NAMES.abd}`);
    const pick = el.createEl("button", { text: this.file?.name ?? "Choose your PDF…" });
    const input = el.createEl("input", { type: "file", attr: { accept: ".pdf" } });
    input.hide();
    pick.onclick = () => input.click();
    el.createEl("p", { cls: "setting-item-description", text: "The Anchor Bible Dictionary is a paid work, so Catena can't include it. This works with your own copy as one PDF with all six volumes and the article index at the front. It never leaves this computer. Reading its 9,900 pages takes several minutes." });
    const [, add] = this.buttons([
      { text: "Cancel", run: () => this.close() },
      { text: "Add", cta: true, run: () => { if (this.file) void this.startDictionary({ id: "abd", data: this.file.data }); } },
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

export function openAddDictionary(plugin: CatenaPlugin, id: DictionaryId, onDone?: () => void): void {
  if (!Platform.isDesktopApp) return void new Notice("Catena: add dictionaries on a computer.");
  if (plugin.importRunning) return void new Notice("Catena: another import is still running.");
  new DictionaryModal(plugin.app, plugin, id, onDone).open();
}

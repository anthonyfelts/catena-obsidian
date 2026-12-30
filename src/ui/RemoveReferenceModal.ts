/** Remove a lexicon or a Bible dictionary. */
import { type App, Modal, Notice } from "obsidian";
import type CatenaPlugin from "../main";
import { DICTIONARY_NAMES } from "../core/dictionary";
import { LEXICON_NAMES } from "../core/greek";
import { type Reference, removeReference } from "../jobs/removeBook";
import { ready } from "./BookModals";

/** Imported from the user's own file; the others can be downloaded again. */
const OWN = ["bdag", "abd"];

class RemoveReferenceModal extends Modal {
  constructor(app: App, private plugin: CatenaPlugin, private ref: Reference, private onDone?: () => void) {
    super(app);
  }

  onOpen(): void {
    const { contentEl: el, ref, plugin } = this;
    const name = ref.kind === "lexicons" ? LEXICON_NAMES[ref.id] : `the ${DICTIONARY_NAMES[ref.id]}`;
    this.modalEl.addClass("catena-setup");
    this.setTitle(`Remove ${name}?`);
    el.createEl("p", { text: `It goes to the trash. Your notes and highlights stay. ${OWN.includes(ref.id) ? "To use it again, add it from your own file." : "You can add it again for free."}` });
    const row = el.createDiv({ cls: "modal-button-container" });
    row.createEl("button", { text: "Cancel" }).onclick = () => this.close();
    const go = row.createEl("button", { text: "Remove", cls: "mod-warning" });
    go.onclick = async () => {
      go.disabled = true;
      if (plugin.importRunning) {
        new Notice("Catena: another import is still running.");
        return this.close();
      }
      plugin.importRunning = true;
      try {
        await removeReference(plugin.io, ref);
        new Notice(`Catena: ${name} was moved to the trash.`);
      } catch (e) {
        console.error("Catena: removing failed:", e);
        new Notice(`Catena: could not remove ${name} (${(e as Error).message}). You can try again.`, 0);
      } finally {
        plugin.importRunning = false;
        plugin.booksChanged();
      }
      this.close();
    };
  }

  onClose(): void {
    this.contentEl.empty();
    this.onDone?.();
  }
}

export function openRemoveReference(plugin: CatenaPlugin, ref: Reference, onDone?: () => void): void {
  if (ready(plugin)) new RemoveReferenceModal(plugin.app, plugin, ref, onDone).open();
}

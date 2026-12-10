/** "Delete highlight": moves the highlight's note to the trash, asking first when it holds the owner's writing. */
import { App, MarkdownView, Modal, Notice, Setting } from "obsidian";
import type CatenaPlugin from "../main";
import { hasOwnerText } from "../core/highlight";
import { HighlightNoteMoved } from "../core/store";

export async function deleteHighlight(plugin: CatenaPlugin, path: string): Promise<void> {
  try {
    // text typed a moment ago may not be on disk yet: save it so the check and the trashed copy have it
    for (const leaf of plugin.app.workspace.getLeavesOfType("markdown")) {
      if (leaf.view instanceof MarkdownView && leaf.view.file?.path === path) await leaf.view.save();
    }
    if (hasOwnerText(await plugin.io.read(path)) && !(await confirmDelete(plugin.app))) return;
    // the vault "delete" event updates the index, which redraws the reader, study pages and panel
    await plugin.writer.trashHighlight(path);
    new Notice("Catena: highlight moved to the trash.");
  } catch (e) {
    if (e instanceof HighlightNoteMoved) {
      new Notice("Catena: this highlight's note was moved outside Highlights/, so Catena won't delete it. Delete the note in Obsidian instead.");
      return;
    }
    console.error("Catena: deleting highlight failed", path, e);
    new Notice(`Catena: could not delete the highlight (${(e as Error).message}).`);
  }
}

function confirmDelete(app: App): Promise<boolean> {
  return new Promise((resolve) => new ConfirmDeleteModal(app, resolve).open());
}

class ConfirmDeleteModal extends Modal {
  private confirmed = false;

  constructor(app: App, private done: (ok: boolean) => void) {
    super(app);
  }

  onOpen(): void {
    this.setTitle("Delete highlight?");
    this.contentEl.createEl("p", { text: "This highlight has a note with your writing in it. Both will be moved to the trash." });
    new Setting(this.contentEl)
      .addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()))
      .addButton((b) => b.setButtonText("Delete").setWarning().onClick(() => { this.confirmed = true; this.close(); }));
  }

  onClose(): void {
    this.contentEl.empty();
    this.done(this.confirmed);
  }
}

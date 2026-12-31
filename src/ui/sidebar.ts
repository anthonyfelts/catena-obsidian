/** The right sidebar after the first setup of a vault. Runs once: later the sidebar is the user's to arrange. */
import type { WorkspaceLeaf, WorkspaceSplit } from "obsidian";
import type CatenaPlugin from "../main";
import { isStockWelcome, WELCOME, WELCOME_PATH } from "../jobs/welcome";
import { revealVersePanel, VIEW_TYPE_VERSE_PANEL } from "./VersePanel";
import { VIEW_TYPE_WORD_PANEL } from "./WordPanel";

export type FirstSetup = "new" | "existing";

/** Before an import: null if the vault has a Bible already, "new" if it holds nothing of the user's. */
export async function firstSetup(plugin: CatenaPlugin, resumed = false): Promise<FirstSetup | null> {
  if ((await plugin.store.translations().catch(() => [])).length) return null;
  const { vault } = plugin.app;
  // an interrupted setup has left files of its own
  const files = vault.getFiles().filter((f) => !(resumed && /^(_system|Bible)\//.test(f.path)));
  if (files.some((f) => f.path !== WELCOME_PATH)) return "existing";
  if (!files.length) return "new";
  const note = await vault.read(files[0]);
  return isStockWelcome(note) || note === WELCOME ? "new" : "existing";
}

/**
 * New vault: Catena's panels before Obsidian's tabs. Existing one: only add the verse panel, last.
 * Obsidian's tabs are not closed: it opens them again at every start while their core plugins are on.
 */
export async function arrangeSidebar(plugin: CatenaPlugin, setup: FirstSetup, greek: boolean): Promise<void> {
  const { workspace } = plugin.app;
  if (setup === "new") {
    let tab: WorkspaceLeaf | null = null;
    workspace.iterateAllLeaves((l) => { if (l.getRoot() === workspace.rightSplit) tab ??= l; });
    const group = (tab as WorkspaceLeaf | null)?.parent;
    const types = [VIEW_TYPE_VERSE_PANEL, ...(greek ? [VIEW_TYPE_WORD_PANEL] : [])].filter((t) => !workspace.getLeavesOfType(t).length);
    for (const [i, type] of types.entries()) {
      // a tab group takes leaves too; the public type only names splits
      const leaf = group ? workspace.createLeafInParent(group as unknown as WorkspaceSplit, i) : workspace.getRightLeaf(false);
      await leaf?.setViewState({ type });
    }
  }
  await revealVersePanel(plugin);
}

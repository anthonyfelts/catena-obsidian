import { MarkdownView, type Menu } from "obsidian";
import type CatenaPlugin from "../main";
import { DICTIONARIES } from "../core/dictionary";
import { revealDictionaryPanel } from "./DictionaryPanel";
import { ReaderView } from "./ReaderView";

export const LOOKUP_TITLE = "Look up in Bible dictionary";
const MAX_TERM = 80;

/** The user's current selection: editor first, then the reader, then the DOM. Null when empty or over 80 characters. */
export function selectionTerm(plugin: CatenaPlugin): string | null {
  const ws = plugin.app.workspace;
  const raw =
    ws.getActiveViewOfType(MarkdownView)?.editor?.getSelection() ||
    ws.getActiveViewOfType(ReaderView)?.selection()?.text ||
    window.getSelection()?.toString() ||
    "";
  const t = raw.trim();
  return t && t.length <= MAX_TERM ? t : null;
}

/** Whether a dictionary is imported. Cached per store version; refreshes `plugin.dictAvailable`. */
let cache: { store: unknown; version: number; ok: boolean } | null = null;
export async function hasDictionary(plugin: CatenaPlugin): Promise<boolean> {
  const { store } = plugin;
  if (cache && cache.store === store && cache.version === store.version) {
    plugin.dictAvailable = cache.ok;
    return cache.ok;
  }
  const version = store.version;
  const ok = (await Promise.all(DICTIONARIES.map((id) => store.dictIndex(id).catch(() => null)))).some(Boolean);
  cache = { store, version, ok };
  plugin.dictAvailable = ok;
  return ok;
}

export function lookupSelection(plugin: CatenaPlugin, term: string): void {
  void revealDictionaryPanel(plugin, { term }).catch(console.error);
}

/** Adds the menu item when a dictionary is available and there is a term. */
export function addLookupItem(menu: Menu, plugin: CatenaPlugin, term: string): void {
  if (!plugin.dictAvailable || !term.trim()) return;
  menu.addItem((i) => i.setTitle(LOOKUP_TITLE).setIcon("book-open").onClick(() => lookupSelection(plugin, term.trim())));
}

export function lookupCheckCallback(plugin: CatenaPlugin) {
  return (checking: boolean): boolean => {
    if (!plugin.dictAvailable) return false;
    const term = selectionTerm(plugin);
    if (!term) return false;
    if (!checking) lookupSelection(plugin, term);
    return true;
  };
}

/** A refresh function for plugin.dictAvailable that does nothing while store.version is unchanged. */
export function dictRefresher(plugin: CatenaPlugin): () => void {
  let seen = -1;
  return () => {
    if (plugin.store.version === seen) return;
    seen = plugin.store.version;
    void hasDictionary(plugin).catch(console.error);
  };
}

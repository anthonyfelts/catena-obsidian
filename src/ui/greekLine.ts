/** The clickable NA28 Greek line shown in Compare and the verse panel. */
import type CatenaPlugin from "../main";
import { BOOKS } from "../core/canon";
import { parseVerseKey } from "../core/verses";

/**
 * Mutable hook, set from main.ts (Task 6). A word click calls `greekWordActions.click`;
 * while it is unset, clicks do nothing.
 */
export const greekWordActions: {
  click?: (plugin: CatenaPlugin, w: { key: string; index: number }) => void;
} = {};

/** Render the NA28 line for `key` into `parent`. Returns false (rendering nothing) when there is none to show. */
export async function renderGreekLine(
  plugin: CatenaPlugin,
  parent: HTMLElement,
  key: string,
  opts: { emphasize?: number; label?: boolean } = {},
): Promise<boolean> {
  if (!plugin.settings.showGreek) return false;
  const v = parseVerseKey(key);
  if (!v) return false;
  const bi = BOOKS.indexOf(v.book);
  if (bi < 0 || bi < BOOKS.indexOf("Matthew")) return false;
  let chapter;
  try {
    chapter = await plugin.store.greekChapter(v.book, v.chapter);
  } catch (e) {
    console.error("Catena Greek line:", e);
    return false;
  }
  if (!chapter) return false;
  const words = chapter[String(v.verse)] ?? [];
  const line = parent.createDiv({ cls: "catena-greek-line" });
  if (opts.label !== false) line.createSpan({ text: "NA28: ", cls: "catena-sp-compare-label" });
  if (!words.length) {
    line.createSpan({ text: "Not in NA28", cls: "catena-sp-absent" });
    return true;
  }
  words.forEach((w, index) => {
    if (index) line.appendText(" ");
    const a = line.createEl("a", {
      text: w.surface,
      cls: "catena-greek-word",
      attr: { href: "#", "data-lemma": w.lemma, "data-morph": w.morph, "data-verse": key, "data-index": String(index) },
    });
    if (index === opts.emphasize) a.addClass("is-emphasized");
    a.onclick = (e) => {
      e.preventDefault();
      greekWordActions.click?.(plugin, { key, index });
    };
  });
  return true;
}

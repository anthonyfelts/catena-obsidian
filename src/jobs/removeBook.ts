/** Remove an imported book or Bible. Everything goes to the trash, and the user's writing stays. */
import type { Settings } from "../core/types";
import { REGION_END, REGION_START } from "../core/verify";
import type { DictionaryId } from "../core/dictionary";
import type { LexiconId } from "../core/greek";
import type { ImportIO } from "./importWriter";

const ID = /^[a-z0-9-]+$/;
const SETTINGS = "_system/settings.json";

/** False only for a book note exactly as the importer made it. */
export function hasOwnerWriting(note: string): boolean {
  const text = note.replace(/\r\n/g, "\n");
  const s = text.indexOf(REGION_START);
  const e = text.indexOf(REGION_END);
  if (s < 0 || e < s) return true;
  const head = text.slice(0, s);
  const tail = text.slice(e + REGION_END.length);
  return !/^---\n(?:(?:type|book_id|title|author|content_fingerprint): .*\n)+---\n# .*\n\n$/.test(head) || !/^\s*## Notes\s*$/.test(tail);
}

export type Removal = {
  kind: "book" | "bible";
  id: string;
  /** The book's note, when it has one. */
  notePath: string | null;
};

async function trashIfThere(io: ImportIO, path: string): Promise<void> {
  if (await io.exists(path)) await io.trashPath(path);
}

/** The data folder goes last: until then the book stays listed, so an interrupted removal can be repeated. */
export async function removeFromVault(io: ImportIO, r: Removal, flush: (path: string) => Promise<void> = async () => {}): Promise<{ noteKept: boolean }> {
  if (!ID.test(r.id)) throw new Error(`invalid book id ${r.id}`);
  let noteKept = false;
  if (r.kind === "bible") {
    const settings = JSON.parse(await io.read(SETTINGS)) as Settings;
    if (settings.default_translation === r.id) throw new Error("the default Bible can't be removed; choose another default first");
    await io.process(SETTINGS, (now) => {
      const s = JSON.parse(now) as Settings;
      delete s.translations[r.id];
      return `${JSON.stringify(s, null, 2)}\n`;
    });
  } else if (r.notePath && /^Books\/[^/]+\.md$/.test(r.notePath) && (await io.exists(r.notePath))) {
    await flush(r.notePath);
    if (hasOwnerWriting(await io.read(r.notePath))) noteKept = true;
    else await io.trashPath(r.notePath);
  }
  await trashIfThere(io, `_system/epubs/${r.id}.epub`);
  await trashIfThere(io, `_system/${r.kind === "bible" ? "bibles" : "books"}/${r.id}`);
  return { noteKept };
}

export type Reference = { kind: "lexicons"; id: LexiconId } | { kind: "dictionaries"; id: DictionaryId };

/** A lexicon or dictionary is only its data folder: nothing the user wrote is in it. */
export async function removeReference(io: ImportIO, r: Reference): Promise<void> {
  if (!ID.test(r.id)) throw new Error(`invalid id ${r.id}`);
  await trashIfThere(io, `_system/${r.kind}/${r.id}`);
}

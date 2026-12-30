/** Writes the importer's output to the vault. The only module that may write study pages, EPUB copies
 * and imported data; it never changes anything the user wrote. */
import { ForbiddenWrite, normalizeVaultPath, type VaultIO } from "../core/store";
import { isStockWelcome, WELCOME, WELCOME_PATH } from "./welcome";
import { extractRegion, REGION_END, REGION_START, sha256Hex } from "../core/verify";

export interface ImportIO extends VaultIO {
  /** Create a binary file; fails if it exists. */
  createBinary(path: string, data: ArrayBuffer): Promise<void>;
  /** Move a file or folder to the system or vault trash; never deletes permanently. */
  trashPath(path: string): Promise<void>;
}

const EPUB = /^_system\/epubs\/[^/]+\.epub$/;
const SETTINGS = "_system/settings.json";
const MANIFEST = /^_system\/(bibles|books|greek|lexicons|dictionaries)\/[^/]+\/manifest\.json$/;
// not overrides.json: that holds the user's own corrections
const DATA = /^_system\/(bibles\/[^/]+\/[^/]+|books\/[^/]+\/(refs|cites|sections|profile)|greek\/tagnt\/(chapters\/[^/]+|lemmas)\/[^/]+|lexicons\/(bdag|abbott-smith)\/(index|entries\/[^/]+)|dictionaries\/(abd|tyndale)\/(index|articles\/[^/]+|cites\/[^/]+))\.json$/;
const PAGE = /^(Bible\/[^/]+\/[^/]+ \d+|Books\/[^/]+)\.md$/;
const DELETABLE = /^_system\/(greek\/tagnt\/(chapters\/[^/]+|lemmas)|lexicons\/(bdag|abbott-smith)\/entries|dictionaries\/(abd|tyndale)\/(articles|cites))\/[^/]+\.json$/;
const PARALLEL = 16;

/** Lower ranks are written first. Settings come last, so a half-finished import never looks finished. */
function rank(path: string): number {
  if (EPUB.test(path)) return 0;
  if (path === SETTINGS) return 4;
  if (MANIFEST.test(path)) return 3;
  if (DATA.test(path)) return 1;
  if (PAGE.test(path)) return 2;
  throw new ForbiddenWrite(path, "not something an import writes");
}

const TEXT_LINE = /^(text:[ \t]+)([^\s>|"'#][^\r\n]*?)([ \t]+#[^\r\n]*|[ \t]*)(?=\r?$)/m;

/** `head` with the `text:` property set to `label`, by the importer's own rules (studypages.py). */
function setTextLabel(head: string, label: string): string {
  const open = /^---[ \t]*\r?\n/.exec(head);
  if (!open) return head;
  const close = /^---[ \t]*\r?$/m.exec(head.slice(open[0].length));
  if (!close) return head;
  const end = open[0].length + close.index + close[0].length;
  const fm = head.slice(0, end);
  const m = TEXT_LINE.exec(fm);
  if (!m || /^\r?\n[ \t]+\S/.test(fm.slice(m.index + m[0].length))) return head;
  const at = m.index + m[1].length;
  return fm.slice(0, at) + label + fm.slice(at + m[2].length) + head.slice(end);
}

/** The user's page `current` with only its generated text (and `text:` label, unless null) taken from `imported`.
 * Null when `current` has no intact pair of markers: such a page is left alone. */
export function mergePage(current: string, imported: string, label: string | null): string | null {
  const region = extractRegion(imported);
  if (region === null) throw new Error("the imported page has no generated text");
  if (extractRegion(current) === null) return null;
  const start = current.indexOf(REGION_START) + REGION_START.length;
  const lf = region.replace(/\r\n/g, "\n");
  const head = current.slice(0, start);
  return (label === null ? head : setTextLabel(head, label))
    + (current.includes("\r\n") ? lf.replace(/\n/g, "\r\n") : lf)
    + current.slice(current.indexOf(REGION_END));
}

const decode = (b: Uint8Array) => new TextDecoder("utf-8", { ignoreBOM: true }).decode(b);

export type WriteOutcome = { created: number; updated: number; skipped: string[] };

export class ImportWriter {
  constructor(private io: ImportIO, private hooks: {
    /** Save what an open editor still holds for this page, before it is changed. */
    flush?: (path: string) => Promise<void>;
  } = {}) {}

  /** Throws, before anything is written, if the output holds a path an import may not write or an
   * EPUB that differs from the copy already in the vault. */
  async check(files: Map<string, Uint8Array>, deleted: string[]): Promise<void> {
    for (const p of [...files.keys(), ...deleted]) if (normalizeVaultPath(p) !== p) throw new ForbiddenWrite(p, "invalid path");
    for (const p of deleted) if (!DELETABLE.test(p)) throw new ForbiddenWrite(p, "not something an import removes");
    for (const [p, data] of files) {
      if (rank(p) !== 0 || !(await this.io.exists(p))) continue;
      if ((await sha256Hex(await this.io.readBinary(p))) !== (await sha256Hex(data))) {
        throw new Error("This vault already has a different file under the same name. The vault's own copy is never replaced.");
      }
    }
  }

  async write(files: Map<string, Uint8Array>, deleted: string[], label: string | null,
              onProgress: (done: number, total: number) => void = () => {}): Promise<WriteOutcome> {
    await this.check(files, deleted);
    const out: WriteOutcome = { created: 0, updated: 0, skipped: [] };
    for (const dir of new Set([...files.keys()].map((p) => p.slice(0, p.lastIndexOf("/"))))) if (dir) await this.io.mkdir(dir);
    let done = 0;
    for (let r = 0; r <= 4; r++) {
      if (r === 3) for (const p of deleted) if (await this.io.exists(p)) await this.io.remove(p);
      const group = [...files].filter(([p]) => rank(p) === r);
      for (let i = 0; i < group.length; i += PARALLEL) {
        const results = await Promise.allSettled(group.slice(i, i + PARALLEL).map(([p, data]) =>
          r === 0 ? this.writeEpub(p, data) : r === 2 ? this.writePage(p, decode(data), label, out) : this.io.write(p, decode(data))));
        const failed = results.find((x) => x.status === "rejected") as PromiseRejectedResult | undefined;
        if (failed) throw failed.reason;
        onProgress(done += results.length, files.size);
      }
    }
    return out;
  }

  /** Puts Catena's welcome note in place of Obsidian's, only while that is still word for word as Obsidian made it. */
  async welcome(): Promise<void> {
    if (!(await this.io.exists(WELCOME_PATH))) return;
    await this.hooks.flush?.(WELCOME_PATH);
    if (!isStockWelcome(await this.io.read(WELCOME_PATH))) return;
    await this.io.process(WELCOME_PATH, (now) => (isStockWelcome(now) ? WELCOME : now));
  }

  /** Under a temporary name first, so an interrupted write never leaves half an EPUB. */
  private async writeEpub(path: string, data: Uint8Array): Promise<void> {
    if (await this.io.exists(path)) return; // identical: see check()
    const tmp = `${path}.tmp`;
    if (await this.io.exists(tmp)) await this.io.remove(tmp);
    await this.io.createBinary(tmp, data.slice().buffer);
    await this.io.rename(tmp, path);
  }

  private async writePage(path: string, text: string, label: string | null, out: WriteOutcome): Promise<void> {
    if (!(await this.io.exists(path))) {
      try {
        await this.io.write(path, text);
        out.created++;
        return;
      } catch (e) {
        if (!(await this.io.exists(path))) throw e; // else it appeared meanwhile: treat as existing
      }
    }
    await this.hooks.flush?.(path);
    let skipped = false;
    await this.io.process(path, (now) => {
      const next = mergePage(now, text, label);
      skipped = next === null;
      return next ?? now;
    });
    if (skipped) out.skipped.push(path);
    else out.updated++;
  }
}

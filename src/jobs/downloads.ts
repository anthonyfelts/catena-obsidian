/** Files the importer needs that are too big for the plugin: fetched once from fixed addresses,
 * checked against the checksums below, and kept in the plugin's own folder for next time. */
import { sha256Hex } from "../core/verify";
import { orCancelled } from "./runner";

export type Asset = { name: string; label: string; url: string; size: number; sha256: string };

const PYODIDE = "https://cdn.jsdelivr.net/pyodide/v314.0.8/full";
const STEP_DATA = "https://raw.githubusercontent.com/STEPBible/STEPBible-Data/5de0a47f35f0fc13dfe1430d104e5db8a4285f9c";
const STEPBIBLE = `${STEP_DATA}/Translators%20Amalgamated%20OT%2BNT`;
const RELEASES = "https://github.com/anthonyfelts/catena-obsidian/releases/download";

export const RUNTIME_FILES: Asset[] = [
  { name: "pyodide.asm.wasm", label: "Python", url: `${PYODIDE}/pyodide.asm.wasm`, size: 9597892, sha256: "e14d49ceca9b4a0e274ea918f3a898de2d3880b6e5573a6cfe1a2267ecc70329" },
  { name: "python_stdlib.zip", label: "Python", url: `${PYODIDE}/python_stdlib.zip`, size: 2545550, sha256: "2bd3394a145bfbbe5bbc9d9d6ab9136abbb986c6fef6c142b3a2962227aa5c28" },
];
export const WHEELS: Asset[] = [
  { name: "lxml-6.1.3-cp314-cp314-pyemscripten_2026_0_wasm32.whl", label: "Python", url: `${PYODIDE}/lxml-6.1.3-cp314-cp314-pyemscripten_2026_0_wasm32.whl`, size: 2145850, sha256: "6a0b98f57a538cb6af4868c3499efec2bb52f7ed59fed94b7fbf195d6e40281f" },
  { name: "cssselect-1.6.0-py3-none-any.whl", label: "Python", url: "https://files.pythonhosted.org/packages/08/ae/f24b3aac56ba91a29c9d3a31c07a9ad4e9eb500e5d212742bb6d348edaef/cssselect-1.6.0-py3-none-any.whl", size: 22244, sha256: "6df6eab9b264c0f2092a6e386b33610e1684a25e27925ecebe25e3d97cbf3525" },
];
export const BSB_EPUB: Asset = { name: "bsb.epub", label: "Berean Standard Bible", url: `${RELEASES}/berean-bible/bsb.epub`, size: 3131444, sha256: "c9d6097b9122af0b3e28f1d7d600b42d6dbcda1eef6392a6a7b7cfc68c4c1d32" };
export const GREEK_FILES: Asset[] = [
  { name: "tagnt-mat-jhn.txt", label: "Greek New Testament", url: `${STEPBIBLE}/TAGNT%20Mat-Jhn%20-%20Translators%20Amalgamated%20Greek%20NT%20-%20STEPBible.org%20CC-BY.txt`, size: 14188364, sha256: "d4c0c820fdf9f2b450c9f96ce6103d6875028affd2e44094d753f1329ca1fd85" },
  { name: "tagnt-act-rev.txt", label: "Greek New Testament", url: `${STEPBIBLE}/TAGNT%20Act-Rev%20-%20Translators%20Amalgamated%20Greek%20NT%20-%20STEPBible.org%20CC-BY.txt`, size: 15938967, sha256: "122040eeeaeba50d6abbf67b39cacaff687211bda69b080e5d53927c830d9968" },
];

export const ABBOTT_SMITH: Asset = { name: "tbesg.txt", label: "Abbott-Smith lexicon", url: `${STEP_DATA}/Lexicons/TBESG%20-%20Translators%20Brief%20lexicon%20of%20Extended%20Strongs%20for%20Greek%20-%20STEPBible.org%20CC%20BY.txt`, size: 4736983, sha256: "734a5b64a1152f67604bf09d32f15c0ba537151961752fcf168087b41b4d93ea" };

export const TYNDALE: Asset = { name: "tobd.zip", label: "Tyndale Open Bible Dictionary", url: "https://tyndaleopenresources.com/wp-content/themes/tyndale-openresources/files/TyndaleOpenBibleDictionary.zip", size: 24103432, sha256: "10758ea00dbea7540f9337e43e59c8e4000295c1261e3426bab6f31c31dcff5b" };
/** Reads PDFs; only the Anchor Bible Dictionary needs it. The version in tools/requirements.txt. */
export const PYPDF: Asset = { name: "pypdf-7.3.1-py3-none-any.whl", label: "PDF reader", url: "https://files.pythonhosted.org/packages/0c/27/855f823c6d03844599493065fe6128070150f623bd009eb1cb6c5aa9f7b3/pypdf-7.3.1-py3-none-any.whl", size: 437077, sha256: "2068a8b29c28e498eb1c1fe531c53ef8f9be323252cb42fb9b3d1d3190ea91c3" };

export interface DownloadFiles {
  exists(path: string): Promise<boolean>;
  readBinary(path: string): Promise<ArrayBuffer>;
  writeBinary(path: string, data: ArrayBuffer): Promise<void>;
  mkdir(path: string): Promise<void>;
  remove(path: string): Promise<void>;
  rename(a: string, b: string): Promise<void>;
}
export type Fetch = (url: string) => Promise<{ status: number; body: ArrayBuffer }>;

export class DownloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DownloadError";
  }
}

export class Downloads {
  constructor(private files: DownloadFiles, private dir: string, private fetch: Fetch) {}

  private path(a: Asset): string {
    return `${this.dir}/${a.name}`;
  }

  /** The kept copy, or null when there is none or it is damaged. */
  private async kept(a: Asset): Promise<ArrayBuffer | null> {
    if (!(await this.files.exists(this.path(a)))) return null;
    const data = await this.files.readBinary(this.path(a));
    return (await sha256Hex(data)) === a.sha256 ? data : null;
  }

  /** Bytes still to download for `assets` (kept files are not verified here). */
  async missingBytes(assets: Asset[]): Promise<number> {
    let n = 0;
    for (const a of assets) if (!(await this.files.exists(this.path(a)))) n += a.size;
    return n;
  }

  async get(a: Asset, signal?: AbortSignal): Promise<ArrayBuffer> {
    const kept = await this.kept(a);
    if (kept) return kept;
    let res: { status: number; body: ArrayBuffer };
    try {
      res = await orCancelled(this.fetch(a.url), signal);
    } catch (e) {
      if (signal?.aborted) throw e;
      throw new DownloadError(`Could not download the ${a.label}. Check your internet connection and try again.`);
    }
    if (res.status !== 200) throw new DownloadError(`Could not download the ${a.label} (the server answered ${res.status}). Try again later.`);
    if ((await sha256Hex(res.body)) !== a.sha256) {
      throw new DownloadError(`The downloaded ${a.label} file is damaged or has been changed, so it was not used. Try again later.`);
    }
    await this.keep(a, res.body).catch((e) => console.error("Catena: could not keep a download:", e));
    return res.body;
  }

  private async keep(a: Asset, data: ArrayBuffer): Promise<void> {
    await this.files.mkdir(this.dir);
    const tmp = `${this.path(a)}.tmp`;
    await this.files.writeBinary(tmp, data);
    if (await this.files.exists(this.path(a))) await this.files.remove(this.path(a));
    await this.files.rename(tmp, this.path(a));
  }
}

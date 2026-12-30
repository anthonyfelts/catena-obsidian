/**
 * EPUB content fingerprint, byte-identical to Python `catena_tools.epub.content_fingerprint`:
 * container.xml -> first rootfile's OPF -> spine itemrefs in order (itemrefs missing from the
 * manifest skipped), each href URL-unquoted and posix-normalized against the OPF's directory;
 * sha256 over `href + "\0" + bytes + "\0"` for every spine item. The OPF itself is excluded, so
 * Calibre's metadata edits on the Kindle copy do not change it.
 *
 * Only the entries that are needed are decompressed (fflate's filter); archives above
 * ASYNC_THRESHOLD use fflate's asynchronous unzip.
 */
import { unzip, unzipSync, type Unzipped } from "fflate";

const CONTAINER_NS = "urn:oasis:names:tc:opendocument:xmlns:container";
const OPF_NS = "http://www.idpf.org/2007/opf";
export const ASYNC_THRESHOLD = 50 * 1024 * 1024;

/** Python `posixpath.normpath`. */
export function normPosix(p: string): string {
  if (p === "") return ".";
  const initial = p.startsWith("/") ? (p.startsWith("//") && !p.startsWith("///") ? 2 : 1) : 0;
  const out: string[] = [];
  for (const c of p.split("/")) {
    if (c === "" || c === ".") continue;
    if (c !== ".." || (!initial && !out.length) || (out.length && out[out.length - 1] === "..")) out.push(c);
    else if (out.length) out.pop();
  }
  const s = "/".repeat(initial) + out.join("/");
  return s || ".";
}

/** Python `posixpath.join(a, b)` for two parts. */
function joinPosix(a: string, b: string): string {
  if (b.startsWith("/")) return b;
  if (a === "" || a.endsWith("/")) return a + b;
  return `${a}/${b}`;
}

/** Python `posixpath.dirname`. */
function dirnamePosix(p: string): string {
  const i = p.lastIndexOf("/") + 1;
  let head = p.slice(0, i);
  if (head && head !== "/".repeat(head.length)) head = head.replace(/\/+$/, "");
  return head;
}

/** Python `urllib.parse.unquote` (UTF-8, errors="replace"). */
export function pyUnquote(s: string): string {
  if (!s.includes("%")) return s;
  const dec = new TextDecoder("utf-8");
  let out = "";
  let bytes: number[] = [];
  const flush = () => { if (bytes.length) { out += dec.decode(new Uint8Array(bytes)); bytes = []; } };
  for (let i = 0; i < s.length;) {
    if (s[i] === "%" && /^[0-9a-fA-F]{2}$/.test(s.slice(i + 1, i + 3))) {
      bytes.push(parseInt(s.slice(i + 1, i + 3), 16));
      i += 3;
      continue;
    }
    flush();
    out += s[i++];
  }
  flush();
  return out;
}

function parseXml(bytes: Uint8Array, what: string): Document {
  const doc = new DOMParser().parseFromString(new TextDecoder("utf-8").decode(bytes), "application/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new Error(`EPUB: cannot parse ${what}`);
  return doc;
}

/** Descendants `childName` of any `parentName` element (both in `ns`), in document order. */
function childrenOf(doc: Document, ns: string, parentName: string, childName: string): Element[] {
  const out: Element[] = [];
  for (const parent of Array.from(doc.getElementsByTagNameNS(ns, parentName))) {
    for (const c of Array.from(parent.children)) if (c.namespaceURI === ns && c.localName === childName) out.push(c);
  }
  return out;
}

function unzipSome(data: Uint8Array, want: (name: string) => boolean): Promise<Unzipped> | Unzipped {
  const filter = (f: { name: string }) => want(f.name);
  if (data.byteLength <= ASYNC_THRESHOLD) return unzipSync(data, { filter });
  return new Promise<Unzipped>((resolve, reject) => {
    try {
      unzip(data, { filter }, (err, files) => (err ? reject(err) : resolve(files)));
    } catch (e) {
      reject(e);
    }
  }).catch(() => unzipSync(data, { filter }));
}

function readOne(data: Uint8Array, name: string): Uint8Array {
  const b = unzipSync(data, { filter: (f) => f.name === name })[name];
  if (!b) throw new Error(`EPUB: missing ${name}`);
  return b;
}

const toU8 = (b: ArrayBuffer | Uint8Array) => (b instanceof Uint8Array ? b : new Uint8Array(b));

function readOpf(data: Uint8Array): { opf: Document; opfDir: string } {
  const container = parseXml(readOne(data, "META-INF/container.xml"), "container.xml");
  const rootfile = container.getElementsByTagNameNS(CONTAINER_NS, "rootfile")[0];
  const opfPath = rootfile?.getAttribute("full-path");
  if (!opfPath) throw new Error("EPUB: container.xml has no rootfile");
  return { opf: parseXml(readOne(data, opfPath), opfPath), opfDir: dirnamePosix(opfPath) };
}

const DC_NS = "http://purl.org/dc/elements/1.1/";

/** Title and first author as the EPUB states them ("" when absent). */
export function epubMeta(epubBytes: ArrayBuffer | Uint8Array): { title: string; creator: string } {
  const { opf } = readOpf(toU8(epubBytes));
  const text = (tag: string) => (opf.getElementsByTagNameNS(DC_NS, tag)[0]?.textContent ?? "").replace(/\s+/g, " ").trim();
  return { title: text("title"), creator: text("creator") };
}

/** Spine hrefs (zip entry names) of an EPUB, like Python `Epub.spine`. Only container and OPF are inflated. */
export function spineHrefs(epubBytes: ArrayBuffer | Uint8Array): string[] {
  const { opf, opfDir } = readOpf(toU8(epubBytes));
  const manifest = new Map<string, Element>();
  for (const item of childrenOf(opf, OPF_NS, "manifest", "item")) manifest.set(item.getAttribute("id") ?? "", item);
  const out: string[] = [];
  for (const ref of childrenOf(opf, OPF_NS, "spine", "itemref")) {
    const idref = ref.getAttribute("idref");
    const item = idref === null ? undefined : manifest.get(idref);
    if (!item) continue;
    const href = item.getAttribute("href");
    if (href === null) throw new Error("EPUB: manifest item without href");
    out.push(normPosix(joinPosix(opfDir, pyUnquote(href))));
  }
  return out;
}

/** Inflate just these entries (e.g. one spine item of the vault copy). */
export function readEntries(epubBytes: ArrayBuffer | Uint8Array, names: string[]): Unzipped {
  const want = new Set(names);
  return unzipSync(toU8(epubBytes), { filter: (f) => want.has(f.name) });
}

export async function contentFingerprint(epubBytes: ArrayBuffer | Uint8Array): Promise<string> {
  const data = toU8(epubBytes);
  const spine = spineHrefs(data);
  const wanted = new Set(spine);
  const files = await unzipSome(data, (n) => wanted.has(n));
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (const href of spine) {
    const b = files[href];
    if (!b) throw new Error(`EPUB: missing spine item ${href}`);
    const h = enc.encode(href);
    parts.push(h, new Uint8Array([0]), b, new Uint8Array([0]));
    total += h.length + b.length + 2;
  }
  const all = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { all.set(p, o); o += p.length; }
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", all));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { strToU8, unzipSync, zipSync, type Zippable } from "fflate";
import { contentFingerprint, normPosix, pyUnquote, spineHrefs } from "../src/core/fingerprint";

const dir = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "fingerprint");
const expected = JSON.parse(readFileSync(join(dir, "expected.json"), "utf8")) as {
  content_fingerprint: string; spine: string[];
};
const fixtureBytes = () => {
  const b = readFileSync(join(dir, "synthetic.epub"));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};
const ab = (u: Uint8Array) => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;

function rezip(edit: (files: Record<string, Uint8Array>) => void): ArrayBuffer {
  const files = unzipSync(new Uint8Array(fixtureBytes()));
  edit(files);
  return ab(zipSync(files as Zippable));
}

describe("path helpers mirror Python", () => {
  it("normPosix = posixpath.normpath", () => {
    expect(normPosix("OEBPS/pkg/../Text/./a.xhtml")).toBe("OEBPS/Text/a.xhtml");
    expect(normPosix("a//b/")).toBe("a/b");
    expect(normPosix("../x")).toBe("../x");
    expect(normPosix("a/../..")).toBe("..");
    expect(normPosix("")).toBe(".");
    expect(normPosix("/a/../../b")).toBe("/b");
    expect(normPosix("//a")).toBe("//a");
    expect(normPosix("///a")).toBe("/a");
  });
  it("pyUnquote = urllib.parse.unquote", () => {
    expect(pyUnquote("chapter%20one")).toBe("chapter one");
    expect(pyUnquote("caf%C3%A9")).toBe("café");
    expect(pyUnquote("100%")).toBe("100%");
    expect(pyUnquote("%zz%4")).toBe("%zz%4");
    expect(pyUnquote("a+b")).toBe("a+b");
    expect(pyUnquote("%FF")).toBe("�");
  });
});

describe("contentFingerprint", () => {
  it("equals Python's for the synthetic EPUB", async () => {
    expect(await contentFingerprint(fixtureBytes())).toBe(expected.content_fingerprint);
  });
  it("spineHrefs equals Python's spine (missing itemref skipped, hrefs resolved)", () => {
    expect(spineHrefs(fixtureBytes())).toEqual(expected.spine);
  });
  it("ignores OPF metadata changes but not content changes", async () => {
    const meta = rezip((f) => {
      const opf = new TextDecoder().decode(f["OEBPS/pkg/content.opf"]).replace("<dc:title>Synthetic</dc:title>", "<dc:title>Calibre</dc:title><dc:creator>X</dc:creator>");
      f["OEBPS/pkg/content.opf"] = strToU8(opf);
    });
    expect(await contentFingerprint(meta)).toBe(expected.content_fingerprint);
    const changed = rezip((f) => { f["OEBPS/pkg/local.xhtml"] = strToU8("<html/>"); });
    expect(await contentFingerprint(changed)).not.toBe(expected.content_fingerprint);
    const unused = rezip((f) => { f["OEBPS/Text/unused.xhtml"] = strToU8("<html/>"); });
    expect(await contentFingerprint(unused)).toBe(expected.content_fingerprint);
  });
  it("throws on a missing spine file or a non-EPUB", async () => {
    const missing = rezip((f) => { delete f["OEBPS/pkg/local.xhtml"]; });
    await expect(contentFingerprint(missing)).rejects.toThrow();
    await expect(contentFingerprint(ab(strToU8("not a zip")))).rejects.toThrow();
  });
});

const VAULT = process.env.CATENA_VAULT ?? "/Users/aefelts/logos-vault/logos-vault";
const manifests = (): { path: string; copy: string; fp: string }[] => {
  const out: { path: string; copy: string; fp: string }[] = [];
  for (const kind of ["books", "bibles"]) {
    const base = join(VAULT, "_system", kind);
    if (!existsSync(base)) continue;
    for (const id of readdirSync(base)) {
      const p = join(base, id, "manifest.json");
      if (!existsSync(p)) continue;
      const m = JSON.parse(readFileSync(p, "utf8"));
      out.push({ path: p, copy: join(VAULT, m.copy), fp: m.content_fingerprint });
    }
  }
  return out;
};

describe.skipIf(!existsSync(join(VAULT, "_system")))("real vault: TS fingerprint = importer's", () => {
  it("every manifest's content_fingerprint is reproduced from its EPUB copy", async () => {
    const ms = manifests().filter((m) => existsSync(m.copy));
    expect(ms.length).toBeGreaterThan(0);
    for (const m of ms) {
      const b = readFileSync(m.copy);
      expect(await contentFingerprint(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer), m.path).toBe(m.fp);
    }
  }, 300_000);
});

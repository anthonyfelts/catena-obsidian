// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { strToU8, unzipSync, zipSync } from "fflate";
import { verifyVault, sha256Hex, extractRegion, REGION_START, REGION_END } from "../src/core/verify";
import { contentFingerprint } from "../src/core/fingerprint";
import type { VaultIO } from "../src/core/store";

const epubBuf = (() => {
  const b = readFileSync(join(__dirname, "fixtures/fingerprint/synthetic.epub"));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
})();
const ab = (u: Uint8Array) => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
const enc = (s: string) => ab(strToU8(s));

const page = (body: string, eol = "\n") =>
  ["---", "type: study-page", "---", `${REGION_START}${eol}${body}${eol}${REGION_END}`, "", "## Notes", ""].join(eol);

type Env = { vault: Record<string, string | ArrayBuffer>; ext: Record<string, ArrayBuffer>; io: VaultIO; writes: number };

async function env(): Promise<Env> {
  const fp = await contentFingerprint(epubBuf);
  const sha = await sha256Hex(epubBuf);
  const p1 = page("### v1\nbody");
  const region1 = extractRegion(p1)!;
  const vault: Record<string, string | ArrayBuffer> = {
    "_system/bibles/nasb/manifest.json": JSON.stringify({
      source: "library/nasb.epub", source_sha256: sha, copy: "_system/epubs/nasb.epub", copy_sha256: sha,
      content_fingerprint: fp, imported_at: "x",
      regions: { "Bible/Psalms/Psalm 1.md": await sha256Hex(region1) },
    }),
    "_system/epubs/nasb.epub": epubBuf,
    "Bible/Psalms/Psalm 1.md": p1,
  };
  const ext = { "/proj/library/nasb.epub": epubBuf };
  const e = { vault, ext, writes: 0 } as unknown as Env;
  const nf = (p: string) => new Error("ENOENT " + p);
  e.io = {
    read: async (p) => { const v = vault[p]; if (typeof v !== "string") throw nf(p); return v; },
    readBinary: async (p) => { const v = vault[p]; if (v === undefined || typeof v === "string") throw nf(p); return v; },
    exists: async (p) => p in vault || Object.keys(vault).some((k) => k.startsWith(p + "/")),
    list: async (d) => {
      const s = new Set<string>();
      for (const k of Object.keys(vault)) if (k.startsWith(d + "/")) s.add(d + "/" + k.slice(d.length + 1).split("/")[0]);
      return [...s];
    },
    write: async () => { e.writes++; }, rename: async () => { e.writes++; }, remove: async () => { e.writes++; },
    mkdir: async () => { e.writes++; }, process: async () => { e.writes++; return ""; },
  };
  return e;
}
const opts = (e: Env) => ({ projectRoot: "/proj", readExternal: async (p: string) => { if (!(p in e.ext)) throw new Error("ENOENT"); return e.ext[p]; } });

describe("verifyVault", () => {
  it("clean vault has no mismatches or notes and writes nothing", async () => {
    const e = await env();
    const r = await verifyVault(e.io, opts(e));
    expect(r).toEqual({ checked: { sources: 1, copies: 1, regions: 1 }, mismatches: [], notes: [] });
    expect(e.writes).toBe(0);
  });

  it("skips sources when readExternal is absent", async () => {
    const e = await env();
    const r = await verifyVault(e.io, {});
    expect(r.checked).toEqual({ sources: 0, copies: 1, regions: 1 });
    expect(r.mismatches).toEqual([]);
  });

  it("edited region is a region mismatch", async () => {
    const e = await env();
    e.vault["Bible/Psalms/Psalm 1.md"] = page("### v1\nedited");
    const r = await verifyVault(e.io, opts(e));
    expect(r.mismatches).toHaveLength(1);
    expect(r.mismatches[0]).toMatchObject({ kind: "region", path: "Bible/Psalms/Psalm 1.md" });
    expect(r.mismatches[0].actual).toMatch(/^[0-9a-f]{64}$/);
  });

  it("text outside the markers does not matter", async () => {
    const e = await env();
    e.vault["Bible/Psalms/Psalm 1.md"] = (e.vault["Bible/Psalms/Psalm 1.md"] as string) + "my notes\n";
    expect((await verifyVault(e.io, opts(e))).mismatches).toEqual([]);
  });

  it("missing or duplicated markers give region mismatch with actual null", async () => {
    for (const text of ["no markers here", page("a") + page("b")]) {
      const e = await env();
      e.vault["Bible/Psalms/Psalm 1.md"] = text;
      const r = await verifyVault(e.io, opts(e));
      expect(r.mismatches).toMatchObject([{ kind: "region", actual: null }]);
    }
  });

  it("missing page is kind missing", async () => {
    const e = await env();
    delete e.vault["Bible/Psalms/Psalm 1.md"];
    expect((await verifyVault(e.io, opts(e))).mismatches).toMatchObject([{ kind: "missing", actual: null }]);
  });

  it("modified copy is a copy mismatch; missing copy is missing", async () => {
    const e = await env();
    e.vault["_system/epubs/nasb.epub"] = enc("tampered");
    expect((await verifyVault(e.io, opts(e))).mismatches).toMatchObject([{ kind: "copy", path: "_system/epubs/nasb.epub" }]);
    delete e.vault["_system/epubs/nasb.epub"];
    expect((await verifyVault(e.io, opts(e))).mismatches).toMatchObject([{ kind: "missing", path: "_system/epubs/nasb.epub" }]);
  });

  it("changed source bytes with different content is a source mismatch", async () => {
    const e = await env();
    e.ext["/proj/library/nasb.epub"] = enc("different");
    expect((await verifyVault(e.io, opts(e))).mismatches).toMatchObject([{ kind: "source", path: "library/nasb.epub" }]);
    delete e.ext["/proj/library/nasb.epub"];
    expect((await verifyVault(e.io, opts(e))).mismatches).toMatchObject([{ kind: "missing", path: "library/nasb.epub", actual: null }]);
  });

  it("metadata-only source change is a note, not a mismatch", async () => {
    const e = await env();
    const files = unzipSync(new Uint8Array(epubBuf));
    files["META-INF/extra.txt"] = strToU8("calibre metadata");
    e.ext["/proj/library/nasb.epub"] = ab(zipSync(files));
    const r = await verifyVault(e.io, opts(e));
    expect(r.mismatches).toEqual([]);
    expect(r.notes).toEqual([{ kind: "source-metadata", path: "library/nasb.epub" }]);
  });

  it("region hash on a CRLF page matches the Python CLI (utf-8, own line endings)", async () => {
    const t = `---\r\ntype: study-page\r\n---\r\n${REGION_START}\r\n### v1 é\r\nline two\r\n${REGION_END}\r\n\r\n## Notes\r\n`;
    const region = extractRegion(t);
    expect(region).toBe("\r\n### v1 é\r\nline two\r\n");
    // computed once with catena_tools.regions.sha256_text(extract_region(...))
    expect(await sha256Hex(region!)).toBe("c76e9b5f020cb0b38c80d7b311be86278d2f5e72dba1512e6d034e978d4cb7e7");
  });
});

import { ALL_HIGHLIGHTS_BASE } from "../src/core/store";
import { parseFontSize } from "../src/core/fontSize";

describe("settings and base helpers", () => {
  it("validates the font size", () => {
    expect(parseFontSize("120")).toBe(120);
    for (const bad of ["", "abc", "49", "301", "NaN"]) expect(parseFontSize(bad)).toBeNull();
  });
  it("base path is under Highlights", () => {
    expect(ALL_HIGHLIGHTS_BASE).toBe("Highlights/All highlights.base");
  });
});

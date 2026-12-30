import { beforeEach, describe, expect, it, vi } from "vitest";
import { ABBOTT_SMITH, BSB_EPUB, Downloads, GREEK_FILES, PYPDF, RUNTIME_FILES, TYNDALE, WHEELS, type Asset, type Fetch } from "../src/jobs/downloads";
import { sha256Hex } from "../src/core/verify";
import { bytes, memImportIO } from "./stubs/memImportIO";

let asset: Asset;
beforeEach(async () => { asset = { name: "a.bin", label: "Thing", url: "https://x/a", size: 4, sha256: await sha256Hex("good") }; });
const make = (fetch: Fetch, init: Record<string, string> = {}) => {
  const io = memImportIO(init);
  return { io, d: new Downloads({ ...io, writeBinary: io.createBinary }, "plug/downloads", fetch) };
};
const ok = (s: string): Fetch => vi.fn(async () => ({ status: 200, body: bytes(s) }));

it("the Bible release's name has no number: BRAT would read it as a plugin version", () => {
  expect(/\/releases\/download\/([^/]+)\/bsb\.epub$/.exec(BSB_EPUB.url)?.[1]).toMatch(/^[a-z-]+$/);
});

describe("Downloads", () => {
  it("fetches once, keeps the file, and then works offline", async () => {
    const f = ok("good");
    const { d, io } = make(f);
    expect(await d.missingBytes([asset])).toBe(4);
    await d.get(asset);
    expect(new TextDecoder().decode(await d.get(asset))).toBe("good");
    expect(f).toHaveBeenCalledTimes(1);
    expect(await d.missingBytes([asset])).toBe(0);
    expect([...io.files.keys()]).toEqual(["plug/downloads/a.bin"]);
  });
  it("refuses a file with the wrong checksum and keeps nothing", async () => {
    const { d, io } = make(ok("evil"));
    await expect(d.get(asset)).rejects.toThrow("damaged or has been changed");
    expect(io.files.size).toBe(0);
  });
  it("replaces a damaged kept file", async () => {
    const { d, io } = make(ok("good"), { "plug/downloads/a.bin": "half" });
    await d.get(asset);
    expect(io.text("plug/downloads/a.bin")).toBe("good");
  });
  it("explains a lost connection and a server error", async () => {
    await expect(make(async () => { throw new Error("net::ERR"); }).d.get(asset)).rejects.toThrow("Check your internet connection");
    await expect(make(async () => ({ status: 404, body: bytes("") })).d.get(asset)).rejects.toThrow("answered 404");
  });
  it("still returns the file when it cannot be kept", async () => {
    const { d, io } = make(ok("good"));
    io.failOn = "plug/downloads/a.bin.tmp";
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await d.get(asset)).byteLength).toBe(4);
    err.mockRestore();
  });
  it("stops waiting when cancelled", async () => {
    const c = new AbortController();
    const p = make(() => new Promise(() => {})).d.get(asset, c.signal);
    setTimeout(() => c.abort(), 5);
    await expect(p).rejects.toThrow("Cancelled");
  });
  it("every address is https and has a size and checksum", () => {
    for (const a of [...RUNTIME_FILES, ...WHEELS, ...GREEK_FILES, BSB_EPUB, ABBOTT_SMITH, TYNDALE, PYPDF]) {
      expect(a.url).toMatch(/^https:\/\//);
      expect(a.size).toBeGreaterThan(0);
      expect(a.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
  });
});

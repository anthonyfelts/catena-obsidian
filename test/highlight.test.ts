import { describe, it, expect, vi } from "vitest";
import { parse as parseYaml } from "yaml";
import {
  newObsidianId, koreaderId, notePath, renderNote, fromFrontmatter, replaceKindleSection, type Highlight,
} from "../src/core/highlight";
import { SafeWriter, assertOnlyMutableChanged, type VaultIO } from "../src/core/store";

const loc = (offset: number, extra: object = {}) => ({ spine: 13, href: "OEBPS/ch1.xhtml", path: "/div/p[5]", text: 1, offset, ...extra });
const base = (): Highlight => ({
  id: "hl-20261116-140203-ab12", bookId: "beale-nigtc-revelation", bookTitle: "Beale NIGTC",
  translation: undefined,
  start: loc(412, { cfi: "epubcfi(/6/28!/4/2/10,/1:412,/1:498)" }), end: loc(498),
  quote: "the whole of Rev. 1:1: patterned #after \"Dan.\" 2:28",
  prefix: "…as part of an allusion, since ", suffix: " , 45–47 (cf. LXX)…",
  color: "yellow", origin: "obsidian", created: "2026-11-16T14:02",
  verses: ["Revelation 1:1", "Psalms 23:1", "Daniel 2:28"], status: "ok",
});

function fmOf(note: string): Record<string, unknown> {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(note)!;
  return parseYaml(m[1]);
}

describe("ids", () => {
  it("newObsidianId uses local time and 4 base36 chars", () => {
    const now = new Date(2026, 10, 16, 14, 2, 3);
    expect(newObsidianId(now, () => 0)).toBe("hl-20261116-140203-0000");
    expect(newObsidianId(now, () => 0.5)).toMatch(/^hl-20261116-140203-[0-9a-z]{4}$/);
    expect(newObsidianId(new Date(2026, 0, 2, 3, 4, 5), () => 0.999999999)).toBe("hl-20260102-030405-zzzz");
  });
  it("koreaderId is stable sha256 prefix", async () => {
    const a = await koreaderId("b", "2026-01-01 10:00:00", "/body/DocFragment[3]/body/p/text().5");
    const b = await koreaderId("b", "2026-01-01 10:00:00", "/body/DocFragment[3]/body/p/text().5");
    expect(a).toBe(b);
    expect(a).toMatch(/^kr-[0-9a-f]{12}$/);
    expect(await koreaderId("b", "2026-01-01 10:00:00", "x")).not.toBe(a);
    const { createHash } = await import("node:crypto");
    expect(a).toBe("kr-" + createHash("sha256").update("b|2026-01-01 10:00:00|/body/DocFragment[3]/body/p/text().5").digest("hex").slice(0, 12));
  });
});

describe("notePath", () => {
  it("builds Highlights/<title>/<id>.md and sanitizes", () => {
    expect(notePath(base(), "Beale NIGTC")).toBe("Highlights/Beale NIGTC/hl-20261116-140203-ab12.md");
    expect(notePath(base(), 'A/B\\C:D*E?F"G<H>I|J')).toBe("Highlights/A-B-C-D-E-F-G-H-I-J/hl-20261116-140203-ab12.md");
  });
});

describe("renderNote / fromFrontmatter", () => {
  it("renders spec frontmatter and body", () => {
    const note = renderNote(base(), "[Beale NIGTC, 1:1](obsidian://catena?book=x)");
    expect(note.startsWith("---\ntype: highlight\n")).toBe(true);
    expect(note).toContain('verses:\n  - "[[Revelation 1#^v1]]"\n  - "[[Psalm 23#^v1]]"\n  - "[[Daniel 2#^v28]]"');
    expect(note).toContain("start:\n  spine: 13\n");
    expect(note).toContain("\n> the whole of Rev.");
    expect(note).toContain("\n> — [Beale NIGTC, 1:1](obsidian://catena?book=x)\n");
    expect(note.endsWith("\n## Kindle note\n\n## Notes\n")).toBe(true);
  });
  it("round-trips through a real YAML parser", () => {
    const h = base();
    const back = fromFrontmatter(fmOf(renderNote(h, "[x](y)")), h.id);
    expect(back).toEqual(h);
  });
  it("round-trips koreader, translation, awkward strings, multiline quote", () => {
    const h: Highlight = {
      ...base(), origin: "koreader", translation: "NASB 2020", status: "deleted_on_kindle",
      quote: "line one\nline two: \"q\" # not a comment\n- dash", prefix: " lead", suffix: "trail ",
      koreader: { datetime: "2026-01-01 10:00:00", pos0: "/body/DocFragment[3]/body/p/text().5", pos1: "/body/DocFragment[3]/body/p/text().9" },
      bookTitle: "Title: With # Odd",
    };
    const note = renderNote(h, "[x](y)");
    expect(fromFrontmatter(fmOf(note), h.id)).toEqual(h);
    expect(note).toContain("> line one\n> line two:");
  });
  it("accepts verses given as plain keys and rejects non-highlights", () => {
    const fm = fmOf(renderNote(base(), "[x](y)"));
    expect(fromFrontmatter({ ...fm, type: "book" }, "i")).toBeNull();
    expect(fromFrontmatter({ type: "highlight" }, "i")).toBeNull();
    expect(fromFrontmatter(fm)).toBeNull(); // no id available
  });
});

const rk = (b: string, t: string) => replaceKindleSection(b, t).text;
const NOTE = (kindle: string | null, notes = "my thoughts\n\nmore\n") =>
  "---\ntype: highlight\n---\n> q\n\n" + (kindle === null ? "" : `## Kindle note\n${kindle}\n\n`) + `## Notes\n${notes}`;

function guard(old: string, next: string) {
  assertOnlyMutableChanged("Highlights/x/a.md", old, next);
}

describe("replaceKindleSection", () => {
  it("replaces only the Kindle body, Notes byte-identical", () => {
    const old = NOTE("old text");
    const next = rk(old, "new text");
    expect(next).toBe(NOTE("new text"));
    guard(old, next);
    expect(next.slice(next.indexOf("## Notes"))).toBe(old.slice(old.indexOf("## Notes")));
  });
  it("inserts before ## Notes when missing", () => {
    const old = NOTE(null);
    const next = rk(old, "from kindle");
    expect(next).toBe(NOTE("from kindle"));
    guard(old, next);
  });
  it("handles empty text and CRLF-free Notes with owner headings", () => {
    const old = NOTE("x", "## Sub\nowner `## Kindle note` mention\n");
    const next = rk(old, "");
    guard(old, next);
    expect(next.endsWith("## Notes\n## Sub\nowner `## Kindle note` mention\n")).toBe(true);
  });
  it("EOF insertion without Notes, file ending in a newline", () => {
    for (const old of ["---\na: 1\n---\n> q\n", "> q\n\ntail\n"]) {
      const next = rk(old, "kt");
      guard(old, next);
      expect(next).toBe(old + "## Kindle note\nkt\n");
      guard(next, rk(next, "kt2"));
      expect(rk(next, "kt2")).toBe(old + "## Kindle note\nkt2\n");
    }
  });
  it("no Notes, no Kindle section, no trailing newline: not applied, body unchanged", () => {
    const old = "---\na: 1\n---\n> q";
    expect(replaceKindleSection(old, "kt")).toEqual({ text: old, applied: false });
    expect(replaceKindleSection(NOTE(null), "kt").applied).toBe(true);
  });
  it("section at EOF (no Notes) is rewritten", () => {
    const old = "> q\n\n## Kindle note\nold";
    const next = rk(old, "new");
    guard(old, next);
    expect(next).toBe("> q\n\n## Kindle note\nnew\n");
  });
  it("is idempotent", () => {
    const once = rk(NOTE(null), "t");
    expect(rk(once, "t")).toBe(once);
  });
  it("works through SafeWriter.updateHighlight", async () => {
    const files = new Map<string, string>([["Highlights/x/a.md", "> q\n"]]);
    const io = {
      process: async (p: string, fn: (s: string) => string) => { const n = fn(files.get(p)!); files.set(p, n); return n; },
    } as unknown as VaultIO;
    const w = new SafeWriter(io, vi.fn());
    await w.updateHighlight("Highlights/x/a.md", (t) => rk(t, "hi"));
    expect(files.get("Highlights/x/a.md")).toBe("> q\n## Kindle note\nhi\n");
  });

  const shapes = (eol: string) => {
    const c = (x: string) => x.replace(/\n/g, eol);
    return [
      c("---\ntype: highlight\n---\n> q\n\n## Notes\nmine\n"),
      c("---\ntype: highlight\n---\n> q\n\n## Kindle note\nold\n\n## Notes\nmine\n"),
      c("---\ntype: highlight\n---\n> q\n\n## Kindle note\nold\n"),
      c("> q\n"),
    ];
  };
  for (const eol of ["\n", "\r\n"]) {
    for (const evil of ["## Evil\nx", "## Notes\nfake", "## Kindle note\nzz", "plain\n  ### deep\n#\nok", "kt"]) {
      it(`escapes headings, guard-safe, idempotent (${JSON.stringify(eol)}, ${JSON.stringify(evil)})`, () => {
        const text = evil.replace(/\n/g, eol);
        for (const old of shapes(eol)) {
          const once = replaceKindleSection(old, text);
          expect(once.applied).toBe(true);
          guard(old, once.text);
          expect(replaceKindleSection(once.text, text).text).toBe(once.text);
          guard(once.text, replaceKindleSection(once.text, "other").text);
          if (eol === "\r\n") expect(/(^|[^\r])\n/.test(once.text)).toBe(false);
          const i = old.indexOf("## Notes");
          if (i >= 0) expect(once.text.endsWith(old.slice(i))).toBe(true);
        }
      });
    }
  }
  it("CRLF example keeps one blank line and CRLF throughout", () => {
    const old = "---\r\na: 1\r\n---\r\n> q\r\n\r\n## Kindle note\r\nold\r\n\r\n## Notes\r\nmine\r\n";
    expect(replaceKindleSection(old, "kt").text)
      .toBe("---\r\na: 1\r\n---\r\n> q\r\n\r\n## Kindle note\r\nkt\r\n\r\n## Notes\r\nmine\r\n");
  });
});

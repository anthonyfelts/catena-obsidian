import { describe, expect, it, vi } from "vitest";
vi.mock("obsidian", () => ({ App: class {}, Editor: class {}, FuzzySuggestModal: class {}, Modal: class {}, Notice: class {} }));
import { isProtectedNote } from "../src/ui/modals";

function app(files: Record<string, string | undefined>): any {
  return {
    vault: { getFileByPath: (p: string) => (p in files ? { path: p } : null) },
    metadataCache: { getFileCache: (f: { path: string }) => ({ frontmatter: files[f.path] ? { type: files[f.path] } : undefined }) },
  };
}

describe("isProtectedNote", () => {
  const a = app({ "Notes/sermon.md": undefined, "Notes/odd.md": "study-page", "Misc/b.md": "book", "Misc/h.md": "highlight" });
  it("protects Bible/, Books/ and _system/ paths", () => {
    for (const p of ["Bible/Romans/Romans 8.md", "Books/Beale NIGTC.md", "_system/books/x/overrides.json"]) {
      expect(isProtectedNote(a, p)).toBe(true);
    }
  });
  it("protects frontmatter types study-page and book anywhere", () => {
    expect(isProtectedNote(a, "Notes/odd.md")).toBe(true);
    expect(isProtectedNote(a, "Misc/b.md")).toBe(true);
  });
  it("allows ordinary notes", () => {
    expect(isProtectedNote(a, "Notes/sermon.md")).toBe(false);
    expect(isProtectedNote(a, "Misc/h.md")).toBe(false);
    expect(isProtectedNote(a, "Unknown.md")).toBe(false);
  });
});

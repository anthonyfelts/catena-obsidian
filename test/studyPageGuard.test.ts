import { describe, expect, it, vi } from "vitest";

const notices: string[] = [];
vi.mock("obsidian", () => ({
  Notice: class { constructor(m: string) { notices.push(m); } },
  Menu: class {}, Modal: class {},
}));
vi.mock("../src/ui/ReaderView", () => ({ openReader: vi.fn() }));
vi.mock("../src/ui/readerHighlights", () => ({ highlightLabel: vi.fn(), openHighlightNote: vi.fn() }));

import { openReader } from "../src/ui/ReaderView";
import { openStudyPage, openVerseLink } from "../src/ui/bibleNav";

function app(exists: boolean) {
  return {
    metadataCache: { getFirstLinkpathDest: vi.fn(() => (exists ? { path: "Bible/Romans/Romans 8.md" } : null)) },
    workspace: { openLinkText: vi.fn(async () => {}) },
  } as any;
}

describe("openStudyPage", () => {
  it("opens the verse anchor when the study page exists", async () => {
    const a = app(true);
    expect(await openStudyPage(a, "Romans", 8, 28)).toBe(true);
    expect(a.workspace.openLinkText).toHaveBeenCalledWith("Romans 8#^v28", "", false);
  });
  it("never creates a missing study page: shows a Notice instead", async () => {
    const a = app(false);
    notices.length = 0;
    expect(await openStudyPage(a, "Psalms", 23, 1)).toBe(false);
    expect(a.workspace.openLinkText).not.toHaveBeenCalled();
    expect(a.metadataCache.getFirstLinkpathDest).toHaveBeenCalledWith("Psalm 23", "");
    expect(notices).toEqual(['Catena: no study page "Psalm 23" yet.']);
  });
});

it("openVerseLink follows the setting", async () => {
  const openLinkText = vi.fn(async () => {});
  const app = { metadataCache: { getFirstLinkpathDest: () => ({}) }, workspace: { openLinkText } };
  const plugin = { app, settings: { verseLinkTarget: "study-page" }, store: { settings: async () => ({ default_translation: "bsb" }) } } as any;
  await openVerseLink(plugin, "Romans 8:28");
  expect(openLinkText).toHaveBeenCalledWith("Romans 8#^v28", "", false);
  plugin.settings.verseLinkTarget = "reader";
  await openVerseLink(plugin, "Romans 8:28");
  expect(openReader).toHaveBeenCalledWith(plugin, "bsb", { verse: "Romans 8:28" }, false);
  expect(openLinkText).toHaveBeenCalledTimes(1);
  await openVerseLink(plugin, "Romans 8:28", true);
  expect(openReader).toHaveBeenLastCalledWith(plugin, "bsb", { verse: "Romans 8:28" }, true);
  plugin.settings.verseLinkTarget = "study-page";
  await openVerseLink(plugin, "Romans 8:28", true);
  expect(openLinkText).toHaveBeenLastCalledWith("Romans 8#^v28", "", true);
});

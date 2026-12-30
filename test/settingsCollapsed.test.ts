import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", () => ({ PluginSettingTab: class {}, Setting: class {} }));

import { DEFAULT_SETTINGS, mergeSettings } from "../src/settings";

describe("collapsedSources setting", () => {
  it("defaults to none collapsed", () => {
    expect(DEFAULT_SETTINGS.collapsedSources).toEqual([]);
    expect(mergeSettings(null).collapsedSources).toEqual([]);
  });
  it("keeps saved string entries and drops anything malformed", () => {
    expect(mergeSettings({ collapsedSources: ["dictionary", "book:a"] }).collapsedSources).toEqual(["dictionary", "book:a"]);
    expect(mergeSettings({ collapsedSources: "dictionary" as any }).collapsedSources).toEqual([]);
    expect(mergeSettings({ collapsedSources: ["book:a", 3, null] as any }).collapsedSources).toEqual(["book:a"]);
  });
  it("keeps a saved order of lexicons and dictionaries, and drops anything malformed", () => {
    expect(mergeSettings({ lexiconOrder: ["abbott-smith", 1] as any }).lexiconOrder).toEqual(["abbott-smith"]);
    expect(mergeSettings({ dictionaryOrder: "tyndale" as any }).dictionaryOrder).toEqual([]);
  });
  it("does not share the default array between merges", () => {
    const a = mergeSettings(null);
    a.collapsedSources.push("x");
    expect(mergeSettings(null).collapsedSources).toEqual([]);
  });
});

describe("grey highlight colour setting", () => {
  it("has a default, and older saved colours gain it", () => {
    expect(DEFAULT_SETTINGS.colors.grey).toMatch(/^#[0-9a-f]{6}$/);
    expect(mergeSettings({ colors: { yellow: "#ffff00" } } as any).colors.grey).toBe(DEFAULT_SETTINGS.colors.grey);
    expect(mergeSettings({ lastHighlightColor: "grey" } as any).lastHighlightColor).toBe("grey");
  });
});

describe("orange highlight colour setting", () => {
  it("has a default, and older saved colours gain it", () => {
    expect(DEFAULT_SETTINGS.colors.orange).toMatch(/^#[0-9a-f]{6}$/);
    expect(mergeSettings({ colors: { yellow: "#ffff00" } } as any).colors.orange).toBe(DEFAULT_SETTINGS.colors.orange);
  });
});

describe("verse link target", () => {
  it("defaults to the reader; a saved choice is kept", () => {
    expect(DEFAULT_SETTINGS.verseLinkTarget).toBe("reader");
    expect(mergeSettings(null).verseLinkTarget).toBe("reader");
    expect(mergeSettings({ verseLinkTarget: "study-page" } as any).verseLinkTarget).toBe("study-page");
  });
});

import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", () => ({}));
vi.mock("../src/ui/VersePanel", () => ({ VIEW_TYPE_VERSE_PANEL: "verse", revealVersePanel: vi.fn(async () => {}) }));
vi.mock("../src/ui/WordPanel", () => ({ VIEW_TYPE_WORD_PANEL: "word" }));

import { STOCK_WELCOME } from "../src/jobs/welcome";
import { revealVersePanel } from "../src/ui/VersePanel";
import { arrangeSidebar, firstSetup } from "../src/ui/sidebar";

function setup(files: Record<string, string>, translations: unknown[] = []) {
  const right = {}, left = {};
  const group: any[] = [];
  const parent = { group };
  const leaf = (type: string, root: object = right) => {
    const l: any = { type, parent, getRoot: () => root, setViewState: vi.fn(async (s: any) => { l.type = s.type; }) };
    return l;
  };
  group.push(...["backlink", "outgoing-link", "tag", "all-properties", "outline"].map((t) => leaf(t)));
  const explorer = leaf("file-explorer", left);
  const workspace = {
    rightSplit: right,
    getLeavesOfType: (t: string) => group.filter((l) => l.type === t),
    iterateAllLeaves: (f: (l: any) => void) => [explorer, ...group].forEach(f),
    createLeafInParent: (p: any, i: number) => { const l = leaf("empty"); p.group.splice(i, 0, l); return l; },
  };
  const vault = { getFiles: () => Object.keys(files).map((path) => ({ path })), read: async (f: any) => files[f.path] };
  return { plugin: { app: { workspace, vault }, store: { translations: async () => translations } } as any, types: () => group.map((l) => l.type) };
}

describe("firstSetup", () => {
  it("is new only when the vault holds nothing of the user's", async () => {
    expect(await firstSetup(setup({}).plugin)).toBe("new");
    expect(await firstSetup(setup({ "Welcome.md": STOCK_WELCOME }).plugin)).toBe("new");
    expect(await firstSetup(setup({ "Welcome.md": `${STOCK_WELCOME} Mine.` }).plugin)).toBe("existing");
    expect(await firstSetup(setup({ "Welcome.md": STOCK_WELCOME, "photo.png": "" }).plugin)).toBe("existing");
  });
  it("is null once the vault has a Bible", async () => {
    expect(await firstSetup(setup({}, [{ id: "bsb" }]).plugin)).toBeNull();
  });
  it("looks past the files of an interrupted setup only when it resumes", async () => {
    const { plugin } = setup({ "Bible/John/John 1.md": "" });
    expect(await firstSetup(plugin)).toBe("existing");
    expect(await firstSetup(plugin, true)).toBe("new");
  });
});

describe("arrangeSidebar", () => {
  it("puts Catena's panels before Obsidian's tabs in a new vault", async () => {
    const s = setup({});
    await arrangeSidebar(s.plugin, "new", true);
    expect(s.types()).toEqual(["verse", "word", "backlink", "outgoing-link", "tag", "all-properties", "outline"]);
    expect(revealVersePanel).toHaveBeenCalledTimes(1);
  });
  it("leaves out the Word panel without Greek", async () => {
    const s = setup({});
    await arrangeSidebar(s.plugin, "new", false);
    expect(s.types()).toEqual(["verse", "backlink", "outgoing-link", "tag", "all-properties", "outline"]);
  });
  it("leaves the order alone in a vault already in use", async () => {
    const s = setup({});
    vi.mocked(revealVersePanel).mockClear();
    await arrangeSidebar(s.plugin, "existing", true);
    expect(s.types()).toEqual(["backlink", "outgoing-link", "tag", "all-properties", "outline"]);
    expect(revealVersePanel).toHaveBeenCalledTimes(1);
  });
});

// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

vi.mock("obsidian", () => ({ Notice: class {}, Menu: class {}, Modal: class {} }));
vi.mock("../src/ui/ReaderView", () => ({ openReader: vi.fn() }));
vi.mock("../src/ui/dictLookup", () => ({ addLookupItem: vi.fn() }));

import { attachReaderRefs } from "../src/ui/readerRefs";

describe("attachReaderRefs dispose", () => {
  it("removes its css-change listener from the workspace (no leak per book switch)", () => {
    const ref = { id: "css" };
    const workspace = { on: vi.fn(() => ref), offref: vi.fn() };
    const plugin = { app: { workspace }, store: {} } as any;
    const reader = {
      bookId: "b", view: document.createElement("div"),
      onSectionLoad: vi.fn(() => () => {}), registerEvent: vi.fn(),
    } as any;
    const layer = attachReaderRefs(plugin, reader);
    expect(workspace.on).toHaveBeenCalledWith("css-change", expect.any(Function));
    expect(reader.registerEvent).not.toHaveBeenCalled();
    layer.dispose();
    expect(workspace.offref).toHaveBeenCalledWith(ref);
  });
});

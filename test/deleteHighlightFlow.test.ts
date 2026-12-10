import { beforeEach, describe, expect, it, vi } from "vitest";

const ui = vi.hoisted(() => ({ answer: "Cancel", asked: 0, notices: [] as string[] }));
vi.mock("obsidian", () => {
  class MarkdownView { file: unknown; save = vi.fn(async () => {}); }
  class Modal {
    contentEl = { createEl: () => ({}), empty: () => {} };
    setTitle() {}
    open() { ui.asked++; (this as unknown as { onOpen(): void }).onOpen(); }
    close() { (this as unknown as { onClose(): void }).onClose(); }
  }
  class Setting {
    addButton(cb: (b: unknown) => void) {
      let text = "";
      const b = {
        setButtonText: (t: string) => { text = t; return b; },
        setWarning: () => b,
        onClick: (fn: () => void) => { if (text === ui.answer) queueMicrotask(fn); return b; },
      };
      cb(b);
      return this;
    }
  }
  return { MarkdownView, Modal, Setting, Notice: class { constructor(t: string) { ui.notices.push(t); } } };
});

import { MarkdownView } from "obsidian";
import { deleteHighlight } from "../src/ui/deleteHighlight";
import { HighlightNoteMoved } from "../src/core/store";

const PATH = "Highlights/B/hl-1.md";
const BLANK = "---\ntype: highlight\norigin: obsidian\nstatus: ok\n---\n> q\n> — [B](x)\n\n## Kindle note\n\n## Notes\n";

function setup(text: string, views: MarkdownView[] = []) {
  const disk = { text };
  const trashHighlight = vi.fn(async (_p: string) => {});
  const plugin = {
    app: { workspace: { getLeavesOfType: () => views.map((view) => ({ view })) } },
    io: { read: async () => disk.text },
    writer: { trashHighlight },
  };
  return { disk, trashHighlight, run: () => deleteHighlight(plugin as never, PATH) };
}

beforeEach(() => { ui.answer = "Cancel"; ui.asked = 0; ui.notices = []; });

describe("deleteHighlight", () => {
  it("trashes a note without writing straight away", async () => {
    const s = setup(BLANK);
    await s.run();
    expect(ui.asked).toBe(0);
    expect(s.trashHighlight).toHaveBeenCalledWith(PATH);
  });
  it("asks when there is writing: Cancel keeps it, Delete trashes it", async () => {
    const s = setup(BLANK + "my thought\n");
    await s.run();
    expect(ui.asked).toBe(1);
    expect(s.trashHighlight).not.toHaveBeenCalled();
    ui.answer = "Delete";
    await s.run();
    expect(s.trashHighlight).toHaveBeenCalledTimes(1);
  });
  it("saves an open editor first, so text typed a moment ago is asked about", async () => {
    const view = new (MarkdownView as unknown as new () => MarkdownView)();
    view.file = { path: PATH } as never;
    const s = setup(BLANK, [view]);
    view.save = vi.fn(async () => { s.disk.text = BLANK + "just typed"; });
    await s.run();
    expect(ui.asked).toBe(1);
    expect(s.trashHighlight).not.toHaveBeenCalled();
  });
  it("explains why a note moved outside Highlights/ is left alone", async () => {
    const s = setup(BLANK);
    s.trashHighlight.mockRejectedValue(new HighlightNoteMoved("Elsewhere/x.md"));
    await s.run();
    expect(ui.notices).toHaveLength(1);
    expect(ui.notices[0]).toContain("outside Highlights/");
  });
});

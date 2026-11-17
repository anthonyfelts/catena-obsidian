// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("obsidian", () => ({ Notice: class {} }));
vi.mock("../src/ui/ReaderView", () => ({ openReader: vi.fn() }));

import { renderCites } from "../src/ui/verseSections";

beforeAll(() => {
  const P = HTMLElement.prototype as any;
  P.createEl = function (tag: string, o: { text?: string; cls?: string; attr?: Record<string, string> } = {}) {
    const el = document.createElement(tag);
    if (o.text) el.textContent = o.text;
    if (o.cls) el.className = o.cls;
    for (const [k, v] of Object.entries(o.attr ?? {})) el.setAttribute(k, v);
    this.appendChild(el);
    return el;
  };
  P.createDiv = function (o?: object) { return this.createEl("div", o); };
  P.createSpan = function (o?: object) { return this.createEl("span", o); };
  P.addClass = function (c: string) { this.classList.add(c); };
  P.setText = function (t: string) { this.textContent = t; };
});

describe("renderCites pagination", () => {
  it("shows 20, then 20 more per click, with the remaining count", () => {
    const cites = Array.from({ length: 45 }, (_, i) => ({ bookId: "a", ref: { label: `r${i}`, confidence: "named", snippet: "", start: {} } }));
    const data = { cites: new Map([["Romans 8:28", cites]]), titles: new Map([["a", "Book A"]]) } as any;
    const panel = document.createElement("div");
    renderCites({} as any, panel, data, "Romans 8:28");
    const count = () => panel.querySelectorAll(".catena-sp-cite").length;
    const btn = () => panel.querySelector<HTMLButtonElement>(".catena-sp-more");
    expect(count()).toBe(20);
    expect(btn()!.textContent).toBe("Show more (25)");
    btn()!.click();
    expect(count()).toBe(40);
    expect(btn()!.textContent).toBe("Show more (5)");
    btn()!.click();
    expect(count()).toBe(45);
    expect(btn()).toBeNull();
  });
});

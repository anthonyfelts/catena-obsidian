import { expect, it, vi } from "vitest";
vi.mock("obsidian", () => ({ PluginSettingTab: class {}, Setting: class {}, MarkdownView: class {}, Platform: {}, normalizePath: (p: string) => p, requestUrl: vi.fn() }));
import { importMethod } from "../src/jobs/setup";
import { mergeSettings } from "../src/settings";

it("a new vault starts without the Kindle, with English under the Greek", () => {
  const s = mergeSettings(null);
  expect(s.kindleImport).toBe(false);
  expect(s.showGreek).toBe(true);
  expect(s.showGreekGloss).toBe(true);
});
it("choices already saved are kept", () => {
  const s = mergeSettings({ kindleImport: true, showGreekGloss: false });
  expect([s.kindleImport, s.showGreekGloss]).toEqual([true, false]);
});
it("imports run built in unless uv was chosen on this computer", () => {
  const app = (v: unknown) => ({ loadLocalStorage: () => v }) as any;
  expect([null, undefined, "x", "uv"].map((v) => importMethod(app(v)))).toEqual(["builtin", "builtin", "builtin", "uv"]);
});

import { App, PluginSettingTab, Setting } from "obsidian";
import type CatenaPlugin from "./main";

export type HighlightColor = "yellow" | "green" | "blue" | "pink" | "purple";

export interface CatenaSettings {
  verseLinkTarget: "study-page" | "reader";
  kindleRoot: string;
  colors: Record<HighlightColor, string>;
  /** Colour used by "Highlight" (command / verse menu); set by the last colour picked. */
  lastHighlightColor: HighlightColor;
  readerFontSize: number;
  readerFlow: "scrolled" | "paginated";
}

export const DEFAULT_SETTINGS: CatenaSettings = {
  verseLinkTarget: "study-page",
  kindleRoot: "/Volumes/Kindle",
  colors: {
    yellow: "#fff3a3",
    green: "#c5f0a4",
    blue: "#a9d6ff",
    pink: "#ffc1da",
    purple: "#dcc6ff",
  },
  readerFontSize: 100,
  readerFlow: "scrolled",
  lastHighlightColor: "yellow",
};

export function mergeSettings(saved: Partial<CatenaSettings> | null | undefined): CatenaSettings {
  const out: CatenaSettings = {
    ...DEFAULT_SETTINGS,
    ...(saved ?? {}),
    colors: { ...DEFAULT_SETTINGS.colors, ...(saved?.colors ?? {}) },
  };
  if (!Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS.colors, out.lastHighlightColor)) out.lastHighlightColor = "yellow";
  return out;
}

export class CatenaSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: CatenaPlugin) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    const s = this.plugin.settings;

    new Setting(containerEl)
      .setName("Verse links open")
      .setDesc("Where a Scripture link goes.")
      .addDropdown((d) =>
        d
          .addOption("study-page", "Study page")
          .addOption("reader", "Reader")
          .setValue(s.verseLinkTarget)
          .onChange(async (v) => {
            s.verseLinkTarget = v as CatenaSettings["verseLinkTarget"];
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Kindle root")
      .setDesc("Mount point of the Kindle (desktop only).")
      .addText((t) =>
        t.setValue(s.kindleRoot).onChange(async (v) => {
          s.kindleRoot = v;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName("Reader font size (%)")
      .addText((t) =>
        t.setValue(String(s.readerFontSize)).onChange(async (v) => {
          const n = Number(v);
          if (Number.isFinite(n) && n >= 50 && n <= 300) {
            s.readerFontSize = n;
            await this.plugin.saveSettings();
          }
        }),
      );

    new Setting(containerEl)
      .setName("Reader flow")
      .addDropdown((d) =>
        d
          .addOption("scrolled", "Scrolled")
          .addOption("paginated", "Paginated")
          .setValue(s.readerFlow)
          .onChange(async (v) => {
            s.readerFlow = v as CatenaSettings["readerFlow"];
            await this.plugin.saveSettings();
          }),
      );
  }
}

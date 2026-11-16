import { Plugin } from "obsidian";
import { CatenaSettingTab, CatenaSettings, mergeSettings } from "./settings";

export default class CatenaPlugin extends Plugin {
  settings!: CatenaSettings;

  async onload(): Promise<void> {
    await this.loadSettings();
    this.addSettingTab(new CatenaSettingTab(this.app, this));
  }

  async loadSettings(): Promise<void> {
    this.settings = mergeSettings(await this.loadData());
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}

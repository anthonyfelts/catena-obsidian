import { Notice, Plugin, TAbstractFile } from "obsidian";
import { CatenaSettingTab, CatenaSettings, mergeSettings } from "./settings";
import { SafeWriter, Store, type VaultIO } from "./core/store";
import { obsidianIO } from "./obsidianIO";
import { parseDeepLink } from "./core/deeplink";
import { openReader, ReaderView, VIEW_TYPE_READER } from "./ui/ReaderView";
import { openGoToVerse } from "./ui/bibleNav";
import { OpenBookModal } from "./ui/modals";

type PluginData = Partial<CatenaSettings> & { positions?: Record<string, string> };

export default class CatenaPlugin extends Plugin {
  settings!: CatenaSettings;
  /** Last reader position (CFI) per bookId. */
  positions: Record<string, string> = {};
  io!: VaultIO;
  store!: Store;
  writer!: SafeWriter;

  async onload(): Promise<void> {
    await this.loadSettings();
    this.io = obsidianIO(this.app);
    this.store = new Store(this.io);
    this.writer = new SafeWriter(this.io, (p) => this.store.invalidate(p));
    this.addSettingTab(new CatenaSettingTab(this.app, this));

    this.registerView(VIEW_TYPE_READER, (leaf) => new ReaderView(leaf, this));

    this.addCommand({
      id: "open-book",
      name: "Open book…",
      callback: async () => {
        const books = await this.store.books().catch((e) => {
          console.error(e);
          return [];
        });
        if (!books.length) {
          new Notice("Catena: no imported books found.");
          return;
        }
        new OpenBookModal(this.app, books, (b) => void openReader(this, b.bookId).catch(console.error)).open();
      },
    });

    this.addCommand({
      id: "go-to-verse",
      name: "Go to verse…",
      callback: () => void openGoToVerse(this).catch(console.error),
    });

    this.registerObsidianProtocolHandler("catena", (params) => {
      const link = parseDeepLink(params as Record<string, string>);
      if (!link) {
        new Notice("Catena: invalid link.");
        return;
      }
      void openReader(this, link.bookId, link.target).catch(console.error);
    });

    this.app.workspace.onLayoutReady(() => {
      const touch = (file: TAbstractFile, oldPath?: string) => {
        for (const p of [file.path, oldPath]) {
          if (p && (p.startsWith("_system/") || p.startsWith("Books/"))) this.store.invalidate(p);
        }
      };
      this.registerEvent(this.app.vault.on("modify", (f) => touch(f)));
      this.registerEvent(this.app.vault.on("create", (f) => touch(f)));
      this.registerEvent(this.app.vault.on("delete", (f) => touch(f)));
      this.registerEvent(this.app.vault.on("rename", (f, old) => touch(f, old)));
    });
  }

  async loadSettings(): Promise<void> {
    const data = ((await this.loadData()) ?? {}) as PluginData;
    const { positions, ...settings } = data;
    this.positions = positions && typeof positions === "object" ? { ...positions } : {};
    this.settings = mergeSettings(settings);
  }

  async saveSettings(): Promise<void> {
    await this.savePluginData();
  }

  async savePluginData(): Promise<void> {
    const data: PluginData = { ...this.settings, positions: this.positions };
    await this.saveData(data);
  }
}

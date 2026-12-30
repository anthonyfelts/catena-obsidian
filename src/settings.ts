import { App, Platform, PluginSettingTab, Setting } from "obsidian";
import type CatenaPlugin from "./main";
import type { ImportMethod } from "./jobs/setup";
import { parseFontSize } from "./core/fontSize";

export type HighlightColor = "yellow" | "orange" | "green" | "blue" | "pink" | "purple" | "grey";

export interface CatenaSettings {
  verseLinkTarget: "study-page" | "reader";
  /** Off: the import command and its settings are hidden. Highlights already imported are not affected. */
  kindleImport: boolean;
  kindleRoot: string;
  colors: Record<HighlightColor, string>;
  /** Colour used by "Highlight" (command / verse menu); set by the last colour picked. */
  lastHighlightColor: HighlightColor;
  readerFontSize: number;
  readerFlow: "scrolled" | "paginated";
  /** Per-verse study-page rows in Live Preview (display only). */
  liveRows: boolean;
  /** NA28 Greek line in Compare and the verse panel. */
  showGreek: boolean;
  /** Stack each Greek word's English gloss (TAGNT) under it in the NA28 line. */
  showGreekGloss: boolean;
  /** Cited in sources folded up everywhere: "book:<bookId>" or "dictionary". */
  collapsedSources: string[];
}

export const DEFAULT_SETTINGS: CatenaSettings = {
  verseLinkTarget: "reader",
  kindleImport: false,
  kindleRoot: "/Volumes/Kindle",
  colors: {
    yellow: "#fff3a3",
    orange: "#ffd2a1",
    green: "#c5f0a4",
    blue: "#a9d6ff",
    pink: "#ffc1da",
    purple: "#dcc6ff",
    grey: "#d6d6d6",
  },
  readerFontSize: 100,
  readerFlow: "scrolled",
  lastHighlightColor: "yellow",
  liveRows: true,
  showGreek: true,
  showGreekGloss: true,
  collapsedSources: [],
};

export function mergeSettings(saved: Partial<CatenaSettings> | null | undefined): CatenaSettings {
  const out: CatenaSettings = {
    ...DEFAULT_SETTINGS,
    ...(saved ?? {}),
    colors: { ...DEFAULT_SETTINGS.colors, ...(saved?.colors ?? {}) },
  };
  if (!Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS.colors, out.lastHighlightColor)) out.lastHighlightColor = "yellow";
  out.collapsedSources = Array.isArray(saved?.collapsedSources) ? saved!.collapsedSources.filter((x): x is string => typeof x === "string") : [];
  return out;
}

export const UV_INSTALL = "https://docs.astral.sh/uv/getting-started/installation/";

export class CatenaSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: CatenaPlugin) {
    super(app, plugin);
  }

  /** Default Bible and setup. Filled in once the imported Bibles are known. */
  private displayBible(el: HTMLElement): void {
    void this.plugin.store.translations().catch(() => []).then((bibles) => {
      if (bibles.length) {
        new Setting(el)
          .setName("Default Bible")
          .setDesc("Its text is on your study pages, and it opens for verse links and Go to verse. Changing it keeps your notes and highlights.")
          .addDropdown((d) => {
            for (const b of bibles) d.addOption(b.id, b.label);
            if (!bibles.some((b) => b.id === "bsb")) d.addOption("bsb", "Berean Standard Bible (free download)");
            d.setValue(bibles[0].id).onChange((id) => {
              if (id === bibles[0].id) return;
              const imported = bibles.some((b) => b.id === id);
              this.plugin.openSetup({ bible: imported ? { kind: "imported", id } : { kind: "bsb" }, greek: false }, () => this.display());
            });
          });
      }
      new Setting(el)
        .setName("Set up Catena")
        .setDesc(bibles.length ? "Add your own Bible EPUB, or the Greek New Testament." : "Choose a Bible to start with.")
        .addButton((b) => {
          b.setButtonText(bibles.length ? "Open" : "Set up").onClick(() => this.plugin.openSetup(undefined, () => this.display()));
          if (!bibles.length) b.setCta();
        });
      this.displayMethod(el);
      if (bibles.length) void this.displayBooks(el, bibles[0].id).catch(console.error);
    });
  }

  private displayMethod(el: HTMLElement): void {
    const method = this.plugin.importMethod();
    new Setting(el)
      .setName("Import method")
      .setDesc("Built in needs nothing installed. Python on this computer is faster and needs the free program uv. Saved for this computer only.")
      .addDropdown((d) =>
        d.addOption("builtin", "Built in").addOption("uv", "Python on this computer").setValue(method).onChange((v) => {
          this.plugin.setImportMethod(v as ImportMethod);
          this.display();
        }),
      );
    if (method !== "uv") return;
    const row = new Setting(el).setName("uv").setClass("catena-uv");
    const check = async () => {
      row.setDesc("Looking for uv…");
      const uv = await this.plugin.installedUv().catch(() => null);
      row.setDesc(uv ? `Found uv ${uv.version} at ${uv.path}.` : "Not found. Install it, or enter its full path. ");
      if (!uv) row.descEl.createEl("a", { text: "How to install it", href: UV_INSTALL });
    };
    row
      .addText((t) => t.setPlaceholder("Found automatically").setValue(this.plugin.uvPath()).onChange((v) => this.plugin.setUvPath(v)))
      .addButton((b) => b.setButtonText("Check again").onClick(() => void check()));
    void check();
  }

  private async displayBooks(el: HTMLElement, defaultBible: string): Promise<void> {
    const again = () => this.display();
    new Setting(el)
      .setName("Books")
      .setDesc("Commentaries and other books in this vault. Your EPUB files are copied into it and never leave this computer.")
      .addButton((b) => b.setButtonText("Add a book").setCta().onClick(() => this.plugin.addBook(again)));
    const list = el.createDiv({ cls: "catena-books" });
    const books = (await this.plugin.store.books()).sort((a, b) => a.kind.localeCompare(b.kind) || (a.name ?? a.title).localeCompare(b.name ?? b.title));
    for (const book of books) {
      const row = new Setting(list).setName(book.name ?? book.title);
      if (book.kind === "bible") {
        row.setDesc(book.bookId === defaultBible ? "Bible (default)" : "Bible");
        if (book.bookId === defaultBible) continue;
      } else row.addButton((b) => b.setButtonText("Edit").onClick(() => this.plugin.editBook(book, again)));
      row.addButton((b) => b.setButtonText("Remove").onClick(() => this.plugin.removeBook(book, again)));
    }
  }

  private displayKindle(el: HTMLElement): void {
    const s = this.plugin.settings;
    new Setting(el)
      .setName("Import from Kindle")
      .setDesc("For highlights made in KOReader on a Kindle. Adds the command Import from Kindle.")
      .addToggle((t) =>
        t.setValue(s.kindleImport).onChange(async (v) => {
          s.kindleImport = v;
          await this.plugin.saveSettings();
          this.display();
        }),
      );
    if (!s.kindleImport) return;

    new Setting(el)
      .setName("Kindle root")
      .setDesc("Where the Kindle appears on this computer.")
      .addText((t) =>
        t.setValue(s.kindleRoot).onChange(async (v) => {
          s.kindleRoot = v;
          await this.plugin.saveSettings();
        }),
      );

    const skipped = this.plugin.dismissedKindle;
    new Setting(el)
      .setName("Deleted Kindle highlights")
      .setDesc(`Kindle imports skip highlights whose notes you deleted in Obsidian (${skipped.size} now). Reset to import them again.`)
      .addButton((b) =>
        b.setButtonText("Reset").setDisabled(!skipped.size).onClick(async () => {
          skipped.clear();
          await this.plugin.savePluginData();
          this.display();
        }),
      );
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    const s = this.plugin.settings;

    if (Platform.isDesktopApp) this.displayBible(containerEl.createDiv());

    new Setting(containerEl)
      .setName("Verse links open")
      .setDesc("Where a Scripture link in a book goes: the Bible reader at that verse (default), or the study page.")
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

    if (Platform.isDesktopApp) this.displayKindle(containerEl.createDiv());

    const colors = new Setting(containerEl).setName("Highlight colours").setDesc("Colour of each highlight swatch.");
    for (const c of Object.keys(DEFAULT_SETTINGS.colors) as HighlightColor[]) {
      colors.addColorPicker((p) =>
        p.setValue(s.colors[c]).onChange(async (v) => {
          s.colors[c] = v;
          await this.plugin.saveSettings();
        }),
      );
    }

    const fontSetting = new Setting(containerEl).setName("Reader font size (%)").setDesc("A number from 50 to 300.");
    const feedback = fontSetting.descEl.createDiv({ cls: "mod-warning" });
    fontSetting.addText((t) =>
      t.setValue(String(s.readerFontSize)).onChange(async (v) => {
        const n = parseFontSize(v);
        t.inputEl.toggleClass("mod-invalid", n === null);
        feedback.setText(n === null ? "Enter a number between 50 and 300." : "");
        if (n === null) return;
        s.readerFontSize = n;
        await this.plugin.saveSettings();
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

    new Setting(containerEl)
      .setName("Study-page rows in Live Preview")
      .setDesc("Show the per-verse rows (Cited in, Study notes, …) while editing a study page.")
      .addToggle((t) =>
        t.setValue(s.liveRows).onChange(async (v) => {
          s.liveRows = v;
          await this.plugin.saveSettings();
          this.plugin.refreshLiveRows();
        }),
      );

    new Setting(containerEl)
      .setName("Show Greek line (NA28)")
      .setDesc("Show the clickable Greek text under Compare and in the verse panel (New Testament, once imported). Applies on next render.")
      .addToggle((t) =>
        t.setValue(s.showGreek).onChange(async (v) => {
          s.showGreek = v;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName("English under each Greek word")
      .setDesc("Stack a short English gloss under each word of the NA28 line. Glosses follow Greek word order, so they read as a crib, not a translation. Applies on next render.")
      .addToggle((t) =>
        t.setValue(s.showGreekGloss).onChange(async (v) => {
          s.showGreekGloss = v;
          await this.plugin.saveSettings();
        }),
      );
  }
}

import { App, Platform, PluginSettingTab, Setting } from "obsidian";
import type CatenaPlugin from "./main";
import type { BookInfo } from "./core/types";
import { DICTIONARIES, DICTIONARY_NAMES, type DictionaryId } from "./core/dictionary";
import { LEXICON_NAMES, LEXICONS, type LexiconId } from "./core/greek";
import { ordered } from "./core/order";
import type { Reference } from "./jobs/removeBook";
import type { BookKind } from "./jobs/pending";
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
  /** The order lexicons and dictionaries are shown in; empty: the usual one. */
  lexiconOrder: string[];
  dictionaryOrder: string[];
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
  lexiconOrder: [],
  dictionaryOrder: [],
};

export function mergeSettings(saved: Partial<CatenaSettings> | null | undefined): CatenaSettings {
  const out: CatenaSettings = {
    ...DEFAULT_SETTINGS,
    ...(saved ?? {}),
    colors: { ...DEFAULT_SETTINGS.colors, ...(saved?.colors ?? {}) },
  };
  if (!Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS.colors, out.lastHighlightColor)) out.lastHighlightColor = "yellow";
  for (const k of ["collapsedSources", "lexiconOrder", "dictionaryOrder"] as const) {
    const v: unknown = saved?.[k];
    out[k] = Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  }
  return out;
}

export const UV_INSTALL = "https://docs.astral.sh/uv/getting-started/installation/";

/** The line under a book in the list. */
export function kindLabel(k: BookKind | null): string {
  if (!k) return "";
  if (k.type === "other") return "Other book";
  return k.book ? `Commentary on ${k.book}` : "Commentary on several Bible books";
}

const nameOf = (b: BookInfo) => b.name ?? b.title;

export class CatenaSettingTab extends PluginSettingTab {
  /** Lists that were unfolded with *Manage*; kept while Settings redraws after a change. */
  private unfolded = { bibles: false, books: false };

  constructor(app: App, private plugin: CatenaPlugin) {
    super(app, plugin);
  }

  hide(): void {
    this.unfolded = { bibles: false, books: false };
    super.hide();
  }

  display(): void {
    const { containerEl } = this;
    const scroll = containerEl.scrollTop;
    containerEl.empty();
    const desktop = Platform.isDesktopApp;
    if (desktop) {
      const library = containerEl.createDiv({ cls: "catena-library" });
      // imported Bibles and books are read from the vault; keep the place on the page meanwhile
      void this.displayLibrary(library).catch(console.error).then(() => { if (library.isConnected) containerEl.scrollTop = scroll; });
    }
    this.displayReading(containerEl);
    const greek = containerEl.createDiv();
    this.displayGreek(greek);
    if (desktop) void this.displayLexicons(greek).catch(console.error);
    if (desktop) void this.displayDictionaries(containerEl.createDiv()).catch(console.error);
    this.displayStudyPages(containerEl);
    if (desktop) this.displayAdvanced(containerEl);
  }

  private save = (): Promise<void> => this.plugin.saveSettings();

  // ---- Bibles and books -----------------------------------------------------------------------

  private async displayLibrary(el: HTMLElement): Promise<void> {
    const again = () => this.display();
    const bibles = await this.plugin.store.translations().catch(() => []);
    if (!bibles.length) {
      new Setting(el)
        .setName("Set up Catena")
        .setDesc("Choose a Bible to start with.")
        .addButton((b) => b.setButtonText("Set up").setCta().onClick(() => this.plugin.openSetup(undefined, again)));
      return;
    }
    const all = (await this.plugin.store.books()).sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
    const kinds = new Map(await Promise.all(all.filter((b) => b.kind !== "bible").map(async (b): Promise<[string, string]> => [b.bookId, kindLabel(await this.plugin.bookKind(b))])));

    new Setting(el).setName("Bibles").setHeading();
    new Setting(el)
      .setName("Default Bible")
      .setDesc("Used on study pages and for verse links. Changing it keeps your notes and highlights.")
      .addDropdown((d) => {
        for (const b of bibles) d.addOption(b.id, b.label);
        if (!bibles.some((b) => b.id === "bsb")) d.addOption("bsb", "Berean Standard Bible (free download)");
        d.setValue(bibles[0].id).onChange((id) => {
          if (id === bibles[0].id) return;
          const imported = bibles.some((b) => b.id === id);
          this.plugin.openSetup({ bible: imported ? { kind: "imported", id } : { kind: "bsb" }, greek: false }, again);
        });
      });
    const others = all.filter((b) => b.kind === "bible" && b.bookId !== bibles[0].id);
    if (others.length) this.bookList(el, "bibles", others, new Setting(el).setName("Other Bibles").setDesc(others.map(nameOf).join(", ")), () => "");
    new Setting(el)
      .setName("Add a Bible or the Greek New Testament")
      .setDesc("A Bible added here becomes the default.")
      .addButton((b) => b.setButtonText("Add").onClick(() => this.plugin.openSetup(undefined, again)));

    new Setting(el).setName("Books").setHeading();
    const books = all.filter((b) => b.kind !== "bible");
    const row = new Setting(el)
      .setName(books.length ? `${books.length} ${books.length === 1 ? "book" : "books"}` : "No books yet")
      .setDesc("Commentaries and other books. Your files never leave this computer.");
    if (books.length) this.bookList(el, "books", books, row, (b) => kinds.get(b.bookId) ?? "");
    row.addButton((b) => b.setButtonText("Add a book").setCta().onClick(() => this.plugin.addBook(again)));
  }

  /** Adds *Manage* to `row`, which unfolds the list below it. */
  private bookList(el: HTMLElement, which: "bibles" | "books", books: BookInfo[], row: Setting, desc: (b: BookInfo) => string): void {
    const again = () => this.display();
    const list = el.createDiv({ cls: "catena-books" });
    for (const book of books) {
      const item = new Setting(list).setName(nameOf(book)).setDesc(desc(book));
      if (book.kind !== "bible") item.addButton((b) => b.setButtonText("Edit").onClick(() => this.plugin.editBook(book, again)));
      item.addButton((b) => b.setButtonText("Remove").onClick(() => this.plugin.removeBook(book, again)));
    }
    row.addButton((b) => {
      const show = () => {
        const open = this.unfolded[which];
        list.toggle(open);
        b.setButtonText(open ? "Done" : "Manage");
        b.buttonEl.setAttribute("aria-expanded", String(open));
      };
      b.onClick(() => { this.unfolded[which] = !this.unfolded[which]; show(); });
      show();
    });
  }

  // ---- reading --------------------------------------------------------------------------------

  private displayReading(el: HTMLElement): void {
    const s = this.plugin.settings;
    new Setting(el).setName("Reading").setHeading();
    new Setting(el)
      .setName("Verse links open in")
      .addDropdown((d) =>
        d.addOption("reader", "Reader").addOption("study-page", "Study page").setValue(s.verseLinkTarget).onChange(async (v) => {
          s.verseLinkTarget = v as CatenaSettings["verseLinkTarget"];
          await this.save();
        }),
      );

    const font = new Setting(el).setName("Font size (%)");
    const feedback = font.descEl.createDiv({ cls: "mod-warning" });
    font.addText((t) =>
      t.setValue(String(s.readerFontSize)).onChange(async (v) => {
        const n = parseFontSize(v);
        t.inputEl.toggleClass("mod-invalid", n === null);
        feedback.setText(n === null ? "Enter a number between 50 and 300." : "");
        if (n === null) return;
        s.readerFontSize = n;
        await this.save();
      }),
    );

    new Setting(el)
      .setName("Layout")
      .addDropdown((d) =>
        d.addOption("scrolled", "Scrolled").addOption("paginated", "Paginated").setValue(s.readerFlow).onChange(async (v) => {
          s.readerFlow = v as CatenaSettings["readerFlow"];
          await this.save();
        }),
      );

    const colors = new Setting(el).setName("Highlight colours");
    for (const c of Object.keys(DEFAULT_SETTINGS.colors) as HighlightColor[]) {
      colors.addColorPicker((p) =>
        p.setValue(s.colors[c]).onChange(async (v) => {
          s.colors[c] = v;
          await this.save();
        }),
      );
    }
  }

  private displayGreek(el: HTMLElement): void {
    const s = this.plugin.settings;
    new Setting(el).setName("Greek").setHeading();
    new Setting(el)
      .setName("Show the Greek line")
      .setDesc("The New Testament in Greek (NA28), in Compare and the verse panel. Click a word to look it up.")
      .addToggle((t) =>
        t.setValue(s.showGreek).onChange(async (v) => {
          s.showGreek = v;
          gloss.settingEl.toggle(v);
          await this.save();
        }),
      );
    const gloss = new Setting(el)
      .setName("English under each word")
      .setDesc("In Greek word order, so it is a help for reading, not a translation.")
      .addToggle((t) =>
        t.setValue(s.showGreekGloss).onChange(async (v) => {
          s.showGreekGloss = v;
          await this.save();
        }),
      );
    gloss.settingEl.toggle(s.showGreek);
  }

  private async displayLexicons(el: HTMLElement): Promise<void> {
    const { store } = this.plugin;
    if (!(await store.lemmaShard("alpha"))) return; // no Greek text: nothing to look up
    await this.referenceList(el, {
      kind: "lexicons", all: LEXICONS, names: LEXICON_NAMES, order: "lexiconOrder", title: "Lexicons",
      has: async (id) => !!(await store.lexiconIndex(id)),
      some: "Click a Greek word to read its entry.",
      none: "Click a Greek word to read its entry. Abbott-Smith is free; BDAG needs your own file.",
      add: (id, again) => this.plugin.addLexicon(id, again), short: LEXICON_NAMES,
    });
  }

  private async displayDictionaries(el: HTMLElement): Promise<void> {
    const { store } = this.plugin;
    if (!(await store.translations().catch(() => [])).length) return; // Catena isn't set up yet
    new Setting(el).setName("Bible dictionary").setHeading();
    await this.referenceList(el, {
      kind: "dictionaries", all: DICTIONARIES, names: DICTIONARY_NAMES, order: "dictionaryOrder", title: "Dictionaries",
      has: async (id) => !!(await store.dictIndex(id)),
      some: "Select a word and right-click to look it up.",
      none: "Look up people, places and subjects. Tyndale's dictionary is free; Anchor needs your own PDF.",
      add: (id, again) => this.plugin.addDictionary(id, again), short: { abd: "Anchor", tyndale: "Tyndale" },
    });
  }

  /** The lexicons or dictionaries in the vault, in the order they are shown, and buttons for those that aren't. */
  private async referenceList<T extends LexiconId | DictionaryId>(el: HTMLElement, o: {
    kind: Reference["kind"]; all: readonly T[]; names: Record<T, string>; short: Record<T, string>;
    order: "lexiconOrder" | "dictionaryOrder"; title: string; some: string; none: string;
    has(id: T): Promise<boolean>; add(id: T, again: () => void): void;
  }): Promise<void> {
    const again = () => this.display();
    const has = new Set<T>();
    for (const id of o.all) if (await o.has(id)) has.add(id);
    const shown = ordered(o.all, this.plugin.settings[o.order]).filter((id) => has.has(id));
    const row = new Setting(el).setName(o.title).setDesc(has.size ? o.some : o.none);
    for (const id of [...o.all].reverse()) {
      if (!has.has(id)) row.addButton((b) => b.setButtonText(`Add ${o.short[id]}`).onClick(() => o.add(id, again)));
    }
    const list = el.createDiv({ cls: "catena-books" });
    shown.forEach((id, i) => {
      const item = new Setting(list).setName(o.names[id]);
      if (shown.length > 1 && !i) item.setDesc("Shown first");
      if (i) {
        item.addButton((b) => b.setButtonText("Show first").onClick(async () => {
          this.plugin.settings[o.order] = [id, ...ordered(o.all, this.plugin.settings[o.order]).filter((x) => x !== id)];
          await this.save();
          this.plugin.booksChanged();
          again();
        }));
      }
      item.addButton((b) => b.setButtonText("Remove").onClick(() => this.plugin.removeReference({ kind: o.kind, id } as Reference, again)));
    });
  }

  private displayStudyPages(el: HTMLElement): void {
    const s = this.plugin.settings;
    new Setting(el).setName("Study pages").setHeading();
    new Setting(el)
      .setName("Show verse rows while editing")
      .setDesc("Cited in, Study notes and the other rows under each verse.")
      .addToggle((t) =>
        t.setValue(s.liveRows).onChange(async (v) => {
          s.liveRows = v;
          await this.save();
          this.plugin.refreshLiveRows();
        }),
      );
  }

  // ---- advanced -------------------------------------------------------------------------------

  private displayAdvanced(el: HTMLElement): void {
    new Setting(el).setName("Advanced").setHeading();
    this.displayMethod(el);
    this.displayKindle(el);
  }

  private displayMethod(el: HTMLElement): void {
    const method = this.plugin.importMethod();
    new Setting(el)
      .setName("Import method")
      .setDesc("Python on this computer is faster, but needs the free program uv. Saved for this computer only.")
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
}

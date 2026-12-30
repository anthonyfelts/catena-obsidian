import { MarkdownView, Notice, Platform, Plugin, TAbstractFile, TFile } from "obsidian";
import type { EditorView } from "@codemirror/view";
import { CatenaSettingTab, CatenaSettings, mergeSettings } from "./settings";
import { SafeWriter, Store, storeWriteHook } from "./core/store";
import { obsidianIO } from "./obsidianIO";
import { parseDeepLink } from "./core/deeplink";
import { openReader, ReaderView, VIEW_TYPE_READER } from "./ui/ReaderView";
import { openGoToVerse, verseMenuActions } from "./ui/bibleNav";
import type { BookInfo } from "./core/types";
import { kindleIdOf, type Highlight } from "./core/highlight";
import { HighlightIndex } from "./core/highlightIndex";
import { registerStudyPage } from "./ui/studyPage";
import { liveRowsExtension, refreshLiveRows } from "./ui/liveRows";
import { LinkIndex } from "./core/versePanel";
import { greekWordActions } from "./ui/greekLine";
import { DictionaryPanel, dictActions, revealDictionaryPanel, VIEW_TYPE_DICTIONARY_PANEL } from "./ui/DictionaryPanel";
import { addLookupItem, dictRefresher, hasDictionary, lookupCheckCallback } from "./ui/dictLookup";
import { revealWordPanel, WordPanel, VIEW_TYPE_WORD_PANEL } from "./ui/WordPanel";
import { revealVersePanel, studyCursorExtension, VersePanel, VIEW_TYPE_VERSE_PANEL } from "./ui/VersePanel";
import { OpenBookModal, OrphanedHighlightsModal, openInsertVerse } from "./ui/modals";
import { offerSetup, openSetup } from "./ui/SetupModal";
import type { BiblePlan } from "./jobs/bibleJob";
import { importMethod, type ImportMethod, installedUv, setImportMethod, setUvPath, uvPath } from "./jobs/setup";
import type { LexiconId } from "./core/greek";
import { openAddLexicon } from "./ui/LexiconModal";
import type { DictionaryId } from "./core/dictionary";
import { openAddDictionary } from "./ui/DictionaryModal";
import type { Reference } from "./jobs/removeBook";
import { openRemoveReference } from "./ui/RemoveReferenceModal";
import { currentKind } from "./jobs/bookJob";
import { parsePending, type PendingImport } from "./jobs/pending";
import { openAddBook, openEditBook, openRemove } from "./ui/BookModals";
import type { ImportIO } from "./jobs/importWriter";
import type { FingerprintCache } from "./core/koreader";
import { importKoreader } from "./ui/koreaderImport";
import { ensureHighlightsBase, runVerify } from "./ui/verifyCommand";

type PluginData = Partial<CatenaSettings> & { positions?: Record<string, string>; kindleFingerprints?: FingerprintCache; basesCreated?: boolean; dismissedKindle?: string[]; pendingImport?: PendingImport };

export default class CatenaPlugin extends Plugin {
  settings!: CatenaSettings;
  /** Last reader position (CFI) per bookId. */
  positions: Record<string, string> = {};
  /** Content fingerprints of Kindle EPUBs by path (reused while size and mtime match). */
  kindleFingerprints: FingerprintCache = {};
  /** Ids of Kindle highlights whose notes were deleted in Obsidian; imports do not create them again. */
  dismissedKindle = new Set<string>();
  /** Set once the All highlights base was created (or found); it is never recreated. */
  basesCreated = false;
  /** Whether a dictionary is imported; refreshed by hasDictionary (at load, on store changes, on panel open). */
  dictAvailable = false;
  io!: ImportIO;
  /** An import that was interrupted while writing to the vault. */
  pendingImport: PendingImport | null = null;
  /** One import runs at a time. */
  importRunning = false;
  store!: Store;
  writer!: SafeWriter;
  /** Highlight notes by book and verse, from metadataCache frontmatter. */
  highlights = new HighlightIndex();
  /** Verse-link backlinks (`[[Romans 8#^v28]]`) by note, from metadataCache links and embeds. */
  linkIndex = new LinkIndex();

  /** The open verse panel, if any. */
  get versePanel(): VersePanel | null {
    const v = this.app.workspace.getLeavesOfType(VIEW_TYPE_VERSE_PANEL)[0]?.view;
    return v instanceof VersePanel ? v : null;
  }

  onunload(): void {
    delete verseMenuActions.highlight;
    delete verseMenuActions.highlightNote;
    delete verseMenuActions.studyNotes;
    delete greekWordActions.click;
    delete dictActions.verse;
  }

  async onload(): Promise<void> {
    await this.loadSettings();
    this.io = obsidianIO(this.app);
    this.store = new Store(this.io);
    this.writer = new SafeWriter(this.io, storeWriteHook(this.store));
    this.addSettingTab(new CatenaSettingTab(this.app, this));

    this.registerView(VIEW_TYPE_READER, (leaf) => new ReaderView(leaf, this));
    registerStudyPage(this);
    this.registerView(VIEW_TYPE_VERSE_PANEL, (leaf) => new VersePanel(leaf, this));
    this.registerEditorExtension(studyCursorExtension(this));
    this.registerEditorExtension(liveRowsExtension(this));
    this.registerView(VIEW_TYPE_WORD_PANEL, (leaf) => new WordPanel(leaf, this));
    this.addCommand({ id: "open-word-panel", name: "Open Word panel", callback: () => void revealWordPanel(this).catch(console.error) });
    greekWordActions.click = (p, w) => void revealWordPanel(p, w).catch(console.error);
    this.registerView(VIEW_TYPE_DICTIONARY_PANEL, (leaf) => new DictionaryPanel(leaf, this));
    this.addCommand({ id: "open-dictionary", name: "Open Bible dictionary", callback: () => void hasDictionary(this).then(() => revealDictionaryPanel(this)).catch(console.error) });
    this.addCommand({ id: "lookup-dictionary", name: "Look up selection in Bible dictionary", checkCallback: lookupCheckCallback(this) });
    this.registerEvent(this.app.workspace.on("editor-menu", (menu, editor) => addLookupItem(menu, this, editor.getSelection())));
    // dictAvailable is cached for synchronous menus; refresh at load and whenever the store version moves.
    const refreshDict = dictRefresher(this);
    this.app.workspace.onLayoutReady(refreshDict);
    this.registerEvent(this.app.workspace.on("active-leaf-change", refreshDict));
    dictActions.verse = (p, key) => void revealVersePanel(p, key).catch(console.error);
    this.addCommand({ id: "open-verse-panel", name: "Open verse panel", callback: () => void revealVersePanel(this).catch(console.error) });
    verseMenuActions.studyNotes = (ctx) => revealVersePanel(this, ctx.key);
    this.registerHoverLinkSource("catena", { display: "Catena reader", defaultMod: false });

    verseMenuActions.highlight = (ctx) =>
      ctx.reader.highlights?.highlightVerse(ctx.key, ctx.index, ctx.doc, false);
    verseMenuActions.highlightNote = (ctx) =>
      ctx.reader.highlights?.highlightVerse(ctx.key, ctx.index, ctx.doc, true);

    const highlightCommand = (withNote: boolean) => (checking: boolean): boolean => {
      const reader = this.app.workspace.getActiveViewOfType(ReaderView);
      const sel = reader?.selection();
      if (!reader?.highlights || !sel) return false;
      if (!checking) {
        void reader.highlights
          .createFromRange(sel.index, sel.doc, sel.range, this.settings.lastHighlightColor, withNote)
          .catch(console.error);
      }
      return true;
    };
    this.addCommand({ id: "highlight", name: "Highlight selection", checkCallback: highlightCommand(false) });
    this.addCommand({ id: "highlight-note", name: "Highlight selection + note", checkCallback: highlightCommand(true) });
    this.addCommand({
      id: "orphaned-highlights",
      name: "Orphaned highlights",
      callback: () => new OrphanedHighlightsModal(this.app, this.highlights.orphaned()).open(),
    });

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
      id: "import-kindle",
      name: "Import from Kindle",
      checkCallback: (checking) => {
        if (!Platform.isDesktopApp || !this.settings.kindleImport) return false;
        if (!checking) void importKoreader(this, this.settings.kindleRoot).catch((e) => {
          console.error(e);
          new Notice(`Catena: Kindle import failed (${(e as Error).message}).`);
        });
        return true;
      },
    });

    this.addCommand({
      id: "setup",
      name: "Set up Catena",
      checkCallback: (checking) => {
        if (!Platform.isDesktopApp) return false;
        if (!checking) openSetup(this);
        return true;
      },
    });

    this.addCommand({
      id: "add-book",
      name: "Add a book",
      checkCallback: (checking) => {
        if (!Platform.isDesktopApp) return false;
        if (!checking) openAddBook(this);
        return true;
      },
    });

    this.addCommand({
      id: "verify",
      name: "Verify sources",
      callback: () => void runVerify(this).catch((e) => {
        console.error(e);
        new Notice(`Catena: verify failed (${(e as Error).message}).`);
      }),
    });

    this.addCommand({
      id: "go-to-verse",
      name: "Go to verse…",
      callback: () => void openGoToVerse(this).catch(console.error),
    });

    this.addCommand({
      id: "insert-verse",
      name: "Insert verse…",
      editorCallback: (editor, ctx) => void openInsertVerse(this, editor, ctx).catch(console.error),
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
      void offerSetup(this).catch(console.error);
      // "All highlights" Bases view: created (if absent) once a Highlights folder exists at start-up
      // or when the first highlight note is created; never in a vault without highlights.
      const baseOnce = () => void ensureHighlightsBase(this).catch(console.error);
      if (this.app.vault.getFolderByPath("Highlights")) baseOnce();
      this.registerEvent(this.app.vault.on("create", (f) => {
        if (f instanceof TFile && f.extension === "md" && f.path.startsWith("Highlights/")) baseOnce();
      }));
      const touch = (file: TAbstractFile, oldPath?: string) => {
        for (const p of [file.path, oldPath]) {
          if (p && (p.startsWith("_system/") || p.startsWith("Books/"))) this.store.invalidate(p);
        }
        refreshDict();
      };
      this.registerEvent(this.app.vault.on("modify", (f) => touch(f)));
      this.registerEvent(this.app.vault.on("create", (f) => touch(f)));
      this.registerEvent(this.app.vault.on("delete", (f) => touch(f)));
      this.registerEvent(this.app.vault.on("rename", (f, old) => touch(f, old)));

      // verse-link index: initial build, then follow the metadata cache
      const indexLinks = (f: TFile, cache: { links?: { link: string }[]; embeds?: { link: string }[]; frontmatter?: Record<string, unknown> } | null) =>
        this.linkIndex.set(f.path, [...(cache?.links ?? []), ...(cache?.embeds ?? [])], ["highlight", "study-page"].includes(String(cache?.frontmatter?.type)));
      for (const f of this.app.vault.getMarkdownFiles()) indexLinks(f, this.app.metadataCache.getFileCache(f));
      this.registerEvent(this.app.metadataCache.on("changed", (file, _d, cache) => {
        if (file.extension === "md") indexLinks(file, cache);
      }));
      this.registerEvent(this.app.metadataCache.on("deleted", (file) => this.linkIndex.delete(file.path)));
      this.registerEvent(this.app.vault.on("rename", (f, old) => {
        if (f instanceof TFile) this.linkIndex.rename(old, f.path);
      }));

      // highlight index: initial build, then follow the metadata cache
      for (const f of this.app.vault.getMarkdownFiles()) {
        const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
        if (fm?.type === "highlight") this.highlights.set(f.path, fm);
      }
      this.registerEvent(this.app.metadataCache.on("changed", (file, _data, cache) => {
        // a late event for a note deleted meanwhile must not index it again
        if (file.extension !== "md" || !this.app.vault.getFileByPath(file.path)) return;
        this.highlights.set(file.path, cache.frontmatter);
        // a note back from the trash is wanted again
        const h = this.dismissedKindle.size ? this.highlights.get(file.path) : undefined;
        if (h) void this.setKindleDismissed(h, false).catch(console.error);
      }));
      this.registerEvent(this.app.vault.on("delete", (f) => {
        if (!(f instanceof TFile)) return;
        const h = this.highlights.get(f.path);
        this.highlights.delete(f.path);
        // however the note was deleted (reader menu or Obsidian itself), the next import must not bring it back
        if (h) void this.setKindleDismissed(h, true).catch(console.error);
      }));
      this.registerEvent(this.app.vault.on("rename", (f, old) => {
        if (!(f instanceof TFile)) return;
        this.highlights.rename(old, f.path);
        // a rename keeps frontmatter; re-read it in case the cache has the new path already
        const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
        if (fm) this.highlights.set(f.path, fm);
      }));
    });
  }

  /** The Set up Catena screen; with a `plan` it starts at once. */
  openSetup(plan?: BiblePlan, onDone?: () => void): void {
    openSetup(this, plan, onDone);
  }

  importMethod = (): ImportMethod => importMethod(this.app);
  setImportMethod = (m: ImportMethod): void => setImportMethod(this.app, m);
  uvPath = (): string => uvPath(this.app);
  setUvPath = (path: string): void => setUvPath(this.app, path);
  installedUv = () => installedUv(this.app);

  addLexicon(id: LexiconId, onDone?: () => void): void {
    openAddLexicon(this, id, onDone);
  }

  /** Remove a lexicon or dictionary. */
  removeReference(ref: Reference, onDone?: () => void): void {
    openRemoveReference(this, ref, onDone);
  }

  addDictionary(id: DictionaryId, onDone?: () => void): void {
    openAddDictionary(this, id, onDone);
  }

  addBook(onDone?: () => void): void {
    openAddBook(this, onDone);
  }

  /** What kind of book it is, for Settings; null when that can't be read. */
  bookKind = (book: BookInfo) => currentKind(this.io, book.bookId).catch(() => null);

  editBook(book: BookInfo, onDone?: () => void): void {
    openEditBook(this, book, onDone);
  }

  removeBook(book: BookInfo, onDone?: () => void): void {
    openRemove(this, book, onDone);
  }

  /** After books or Bibles were added, changed or removed: everything open shows it at once. */
  booksChanged(): void {
    this.store.invalidate();
    void hasDictionary(this).catch(console.error);
    this.versePanel?.reload();
    this.refreshLiveRows();
    for (const type of [VIEW_TYPE_WORD_PANEL, VIEW_TYPE_DICTIONARY_PANEL]) {
      for (const { view } of this.app.workspace.getLeavesOfType(type)) {
        if (view instanceof WordPanel || view instanceof DictionaryPanel) void view.refresh().catch(console.error);
      }
    }
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      if (leaf.view instanceof MarkdownView && leaf.view.getMode() === "preview") leaf.view.previewMode.rerender(true);
    }
  }

  /** Re-evaluates the Live Preview rows in every open note (after the setting changes). */
  refreshLiveRows(): void {
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      if (!(leaf.view instanceof MarkdownView)) continue;
      const cm = (leaf.view.editor as unknown as { cm?: EditorView }).cm;
      cm?.dispatch({ effects: refreshLiveRows.of(null) });
    }
  }

  private async setKindleDismissed(h: Highlight, dismissed: boolean): Promise<void> {
    const id = await kindleIdOf(h);
    if (!id || this.dismissedKindle.has(id) === dismissed) return;
    if (dismissed) this.dismissedKindle.add(id);
    else this.dismissedKindle.delete(id);
    await this.savePluginData();
  }

  async loadSettings(): Promise<void> {
    const data = ((await this.loadData()) ?? {}) as PluginData;
    const { positions, kindleFingerprints, basesCreated, dismissedKindle, pendingImport, ...settings } = data;
    this.basesCreated = basesCreated === true;
    this.pendingImport = parsePending(pendingImport);
    this.positions = positions && typeof positions === "object" ? { ...positions } : {};
    this.kindleFingerprints = kindleFingerprints && typeof kindleFingerprints === "object" ? { ...kindleFingerprints } : {};
    this.dismissedKindle = new Set(Array.isArray(dismissedKindle) ? dismissedKindle : []);
    this.settings = mergeSettings(settings);
  }

  async saveSettings(): Promise<void> {
    await this.savePluginData();
  }

  async savePluginData(): Promise<void> {
    const data: PluginData = { ...this.settings, positions: this.positions, kindleFingerprints: this.kindleFingerprints, basesCreated: this.basesCreated, dismissedKindle: [...this.dismissedKindle], ...(this.pendingImport ? { pendingImport: this.pendingImport } : {}) };
    await this.saveData(data);
  }
}

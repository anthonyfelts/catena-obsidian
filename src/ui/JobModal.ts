/** Base of the screens that import something: progress, cancelling, results and errors. */
import { type App, Modal, Notice } from "obsidian";
import type CatenaPlugin from "../main";
import { type BiblePlan, type Change, type JobHooks, type Outcome, resumePlan, runBibleJob } from "../jobs/bibleJob";
import { type BookOutcome, type BookPlan, IsBible, runBookJob } from "../jobs/bookJob";
import { DICTIONARY_NAMES } from "../core/dictionary";
import { LEXICON_NAMES } from "../core/greek";
import { type DictionaryOutcome, type DictionaryPlan, runDictionaryJob } from "../jobs/dictionaryJob";
import { type LexiconOutcome, type LexiconPlan, runLexiconJob } from "../jobs/lexiconJob";
import { Cancelled } from "../jobs/runner";
import { LocalPythonError } from "../jobs/localPython";
import { jobDeps, setImportMethod } from "../jobs/setup";
import { openVerse } from "./bibleNav";
import { revealDictionaryPanel } from "./DictionaryPanel";
import { openReader } from "./ReaderView";
import { arrangeSidebar, firstSetup } from "./sidebar";

export const OWN_BIBLES = "NASB 2020, ESV 2007, NKJV Study Bible";
export const mb = (n: number) => `${Math.max(1, Math.round(n / 1e6))} MB`;
export const plural = (n: number, one: string) => `${n.toLocaleString("en")} ${one}${n === 1 ? "" : "s"}`;

type Running = { step: JobHooks["step"]; cancel: HTMLElement };

export abstract class JobModal extends Modal {
  // not "isOpen": Obsidian's Modal has its own, cleared before onClose
  protected isShowing = false;
  /** Whether *Back* on the error screen has a form to return to. */
  protected hasForm = true;
  private abort: AbortController | null = null;
  private writing = false;
  /** Answers a waiting confirmation with "no" when the window is closed. */
  private decline: (() => void) | null = null;
  private offWindow: () => void = () => {};

  constructor(app: App, protected plugin: CatenaPlugin, private onDone?: () => void) {
    super(app);
  }

  protected abstract begin(): void;
  protected abstract showForm(error?: string): void | Promise<void>;

  onOpen(): void {
    this.isShowing = true;
    this.modalEl.addClass("catena-setup");
    // Settings can be a window of its own: closing it must end this screen too
    const win = this.modalEl.ownerDocument.defaultView;
    const gone = () => this.close();
    win?.addEventListener("pagehide", gone);
    this.offWindow = () => win?.removeEventListener("pagehide", gone);
    this.begin();
  }

  onClose(): void {
    if (!this.isShowing) return;
    this.isShowing = false;
    this.offWindow();
    if (!this.writing) this.abort?.abort();
    this.decline?.();
    this.contentEl.empty();
    this.onDone?.();
  }

  protected fresh(title: string): HTMLElement {
    this.titleEl.setText(title);
    this.contentEl.empty();
    return this.contentEl;
  }

  protected buttons(items: { text: string; cta?: boolean; warning?: boolean; run: () => void }[]): HTMLButtonElement[] {
    const row = this.contentEl.createDiv({ cls: "modal-button-container" });
    return items.map((b) => {
      const el = row.createEl("button", { text: b.text, cls: b.cta ? "mod-cta" : b.warning ? "mod-warning" : "" });
      el.onclick = b.run;
      return el;
    });
  }

  private async runJob<T>(title: string, job: (hooks: JobHooks & { again: () => void }) => Promise<T>, done: (t: T) => void, background: (t: T) => string, failed: (e: Error) => void): Promise<void> {
    if (this.plugin.importRunning) {
      new Notice("Catena: another import is still running.");
      return this.close();
    }
    this.plugin.importRunning = true;
    const abort = (this.abort = new AbortController());
    let ui = this.showRunning(title);
    let result: { ok: T } | { error: Error };
    try {
      result = {
        ok: await job({
          signal: abort.signal,
          step: (text, n, total) => ui.step(text, n, total),
          again: () => { ui = this.showRunning(title); },
          writing: () => {
            this.writing = true;
            ui.cancel.hide();
          },
        }),
      };
    } catch (e) {
      result = { error: e as Error };
    } finally {
      this.plugin.importRunning = false;
      this.writing = false;
      this.abort = null;
    }
    if ("ok" in result) {
      this.plugin.booksChanged();
      if (this.isShowing) done(result.ok);
      else {
        new Notice(background(result.ok));
        this.onDone?.();
      }
    } else if (result.error instanceof Cancelled) {
      if (this.isShowing) this.close();
    } else {
      console.error("Catena import:", result.error);
      if (this.isShowing) failed(result.error);
      else new Notice(`Catena: the import did not finish. ${result.error.message}`, 0);
    }
  }

  private showRunning(title: string): Running {
    const el = this.fresh(title);
    const text = el.createEl("p", { cls: "catena-setup-step", text: "Starting…" });
    const bar = el.createEl("progress", { cls: "catena-setup-bar" });
    el.createEl("p", { cls: "setting-item-description", text: "Keep Obsidian visible: hidden windows run much slower. You can't lose notes by stopping." });
    const [cancel] = this.buttons([{ text: "Cancel", run: () => this.close() }]);
    return {
      cancel,
      step: (label, done, total) => {
        text.setText(total > 1 && !label.startsWith("Downloading") ? `${label} (${done.toLocaleString("en")} of ${total.toLocaleString("en")})` : `${label}…`);
        if (total) { bar.max = total; bar.value = done; } else bar.removeAttribute("value");
      },
    };
  }

  protected showError(error: Error, again: () => void, hint?: string): void {
    const el = this.fresh("That didn't work");
    const { message } = error;
    // a lexicon or dictionary starts over: its file is still here, but not in the vault
    const retry = () => void (pending && !("lexicon" in pending || "dictionary" in pending) ? this.resume() : again());
    const pending = this.plugin.pendingImport;
    el.createEl("p", { cls: "mod-warning", text: message.charAt(0).toUpperCase() + message.slice(1) });
    const local = error instanceof LocalPythonError;
    if (hint && !pending && !local) el.createEl("p", { text: hint });
    el.createEl("p", { text: pending ? "Some files were already written. Trying again finishes the import." : "Nothing in your vault was changed." });
    this.buttons([
      { text: "Close", run: () => this.close() },
      ...(this.hasForm && !pending ? [{ text: "Back", run: () => void this.showForm() }] : []),
      { text: "Try again", cta: !local, run: retry },
      ...(local ? [{ text: "Use built in instead", cta: true, run: () => { setImportMethod(this.app, "builtin"); retry(); } }] : []),
    ]);
  }

  /** Finish what `plugin.pendingImport` describes. */
  protected async resume(): Promise<void> {
    const p = this.plugin.pendingImport;
    if (p && "book" in p) {
      if (await this.plugin.io.exists(`_system/epubs/${p.book}.epub`)) return this.startBook({ id: p.book, name: p.name, kind: p.kind });
    } else if (p && "lexicon" in p) {
      if (p.lexicon === "abbott-smith") return this.startLexicon({ id: p.lexicon });
    } else if (p && "dictionary" in p) {
      if (p.dictionary === "tyndale") return this.startDictionary({ id: p.dictionary });
    } else if (p) {
      const plan = await resumePlan(this.plugin.io, p);
      if (plan) return this.startBible(plan, true);
    }
    // the file itself never arrived, so nothing was imported
    this.plugin.pendingImport = null;
    await this.plugin.savePluginData();
    const el = this.fresh("Choose the file again");
    el.createEl("p", { text: "The file had not been copied into the vault yet, so nothing was imported. Add it again." });
    this.buttons([{ text: "Close", run: () => this.close() }]);
  }

  // ---- Bibles -------------------------------------------------------------------------------

  protected startBible(plan: BiblePlan, resumed = false): Promise<void> {
    return this.runJob<Outcome>(
      plan.addOnly ? "Adding a translation" : "Setting up Catena",
      async (hooks) => {
        const first = await firstSetup(this.plugin, resumed);
        const outcome = await runBibleJob(jobDeps(this.plugin), plan, {
          ...hooks,
          confirm: async (change) => {
            if (resumed) return true;
            const yes = await this.confirm(change);
            if (yes) hooks.again();
            return yes;
          },
        });
        // the vault is ready either way: a sidebar that can't be arranged is no reason to say it failed
        if (first) await arrangeSidebar(this.plugin, first, !!plan.greek && !outcome.greekError).catch(console.error);
        return outcome;
      },
      (o) => (plan.addOnly ? this.showTranslationAdded(o) : this.showReady(o)),
      (o) => `Catena: the ${o.label} is ready.`,
      (e) => this.showError(e, () => void this.startBible(plan), plan.bible.kind === "epub"
        ? `Catena can read these Bible EPUBs: ${OWN_BIBLES}. You can also go back and use the free Berean Standard Bible.` : undefined),
    );
  }

  private confirm(c: Change): Promise<boolean> {
    const el = this.fresh("Change the default Bible?");
    el.createEl("p", { text: `${plural(c.pages, "study page")} will get the text of the ${c.to}${c.from && c.from !== c.to ? ` instead of the ${c.from}` : ""}. Your notes and highlights are kept.` });
    if (c.missing.length) {
      const shown = c.missing.slice(0, 20).join(", ");
      const more = c.missing.length > 20 ? ` and ${c.missing.length - 20} more` : "";
      el.createEl("p", { text: `The ${c.to} has no text for ${shown}${more}. Links to ${c.missing.length === 1 ? "that verse" : "those verses"} stop working while it is the default.` });
    }
    return new Promise((resolve) => {
      const answer = (yes: boolean) => { this.decline = null; resolve(yes); };
      this.decline = () => answer(false);
      this.buttons([
        { text: "Cancel", run: () => answer(false) },
        { text: "Change", cta: true, run: () => answer(true) },
      ]);
    });
  }

  private showReady(o: Outcome): void {
    const el = this.fresh("Catena is ready");
    el.createEl("p", { text: `Default Bible: ${o.label}. ${o.created ? `${plural(o.created, "study page")} created. ` : ""}${o.updated ? `${plural(o.updated, "study page")} changed.` : ""}` });
    if (o.skipped.length) {
      el.createEl("p", { cls: "mod-warning", text: `${plural(o.skipped.length, "page")} left alone, because the markers around the Bible text are missing or damaged:` });
      const list = el.createEl("ul");
      for (const p of o.skipped) list.createEl("li", { text: p });
    }
    if (o.greekError) el.createEl("p", { cls: "mod-warning", text: `The Greek New Testament could not be imported: ${o.greekError}` });
    this.buttons([
      { text: "Close", run: () => this.close() },
      { text: "Add a book", run: () => { this.close(); this.plugin.addBook(); } },
      { text: "Open John 1", cta: true, run: () => { this.close(); void openVerse(this.plugin, "John 1:1").catch(console.error); } },
    ]);
  }

  private showTranslationAdded(o: Outcome): void {
    const el = this.fresh("Translation added");
    el.createEl("p", { text: `The ${o.label} is now in Compare and Go to verse. Your default Bible is unchanged; you can change it in Settings.` });
    this.buttons([{ text: "Close", cta: true, run: () => this.close() }]);
  }

  // ---- lexicons -----------------------------------------------------------------------------

  protected startLexicon(plan: LexiconPlan): Promise<void> {
    const name = LEXICON_NAMES[plan.id];
    return this.runJob<LexiconOutcome>(
      `Adding ${name}`,
      (hooks) => runLexiconJob(jobDeps(this.plugin), plan, hooks),
      (o) => {
        const el = this.fresh(`${name} added`);
        el.createEl("p", { text: `${plural(o.entries, "entry").replace("entrys", "entries")}. Click a Greek word under Compare or in the verse panel to read its entry.` });
        this.buttons([{ text: "Close", cta: true, run: () => this.close() }]);
      },
      () => `Catena: ${name} is ready.`,
      (e) => this.showError(e, () => void this.startLexicon(plan)),
    );
  }

  // ---- dictionaries -------------------------------------------------------------------------

  protected startDictionary(plan: DictionaryPlan): Promise<void> {
    const name = DICTIONARY_NAMES[plan.id];
    return this.runJob<DictionaryOutcome>(
      `Adding the ${name}`,
      (hooks) => runDictionaryJob(jobDeps(this.plugin), plan, hooks),
      (o) => {
        const el = this.fresh("Dictionary added");
        el.createEl("p", { text: `The ${name} has ${plural(o.articles, "article")}. Select a word and right-click to look it up. Articles that mention a verse are under Cited in.` });
        this.buttons([
          { text: "Close", run: () => this.close() },
          { text: "Open the dictionary", cta: true, run: () => { this.close(); void revealDictionaryPanel(this.plugin).catch(console.error); } },
        ]);
      },
      () => `Catena: the ${name} is ready.`,
      (e) => this.showError(e, () => void this.startDictionary(plan)),
    );
  }

  // ---- books --------------------------------------------------------------------------------

  protected startBook(plan: BookPlan): Promise<void> {
    return this.runJob<BookOutcome>(
      plan.data ? "Adding the book" : "Importing the book again",
      (hooks) => runBookJob(jobDeps(this.plugin), plan, hooks),
      (o) => this.showBookDone(plan, o),
      () => `Catena: “${plan.name}” is ready.`,
      (e) => (e instanceof IsBible && plan.data ? this.showIsBible(e.label, plan.data) : this.showError(e, () => void this.startBook(plan))),
    );
  }

  private showBookDone(plan: BookPlan, o: BookOutcome): void {
    const el = this.fresh(plan.data ? "Book added" : "Book updated");
    const commentary = plan.kind.type === "commentary";
    el.createEl("p", { text: `${plan.name}: ${plural(o.refs, "verse reference")}${commentary ? `, ${plural(o.sections, "commentary section")}` : ""}.` });
    if (commentary && !o.sections) {
      el.createEl("p", { text: "Catena could not tell which part of this book comments on which verse, so it won't appear under Commentary in the verse panel. It still works in the reader and in Cited in." });
    }
    this.buttons([
      { text: "Close", run: () => this.close() },
      { text: "Open the book", cta: true, run: () => { this.close(); void openReader(this.plugin, plan.id).catch(console.error); } },
    ]);
  }

  private showIsBible(label: string, data: ArrayBuffer): void {
    const el = this.fresh("This is a Bible");
    el.createEl("p", { text: `The file is the ${label}. Add it as another translation? Your default Bible stays the same.` });
    this.buttons([
      { text: "Back", run: () => void this.showForm() },
      { text: "Add translation", cta: true, run: () => void this.startBible({ bible: { kind: "epub", data }, greek: false, addOnly: true }) },
    ]);
  }
}

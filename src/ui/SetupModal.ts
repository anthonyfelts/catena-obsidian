/** The Set up Catena screen; also runs and reports a change of the default Bible. */
import { type App, Modal, Notice, Platform } from "obsidian";
import type CatenaPlugin from "../main";
import { type BibleChoice, type BiblePlan, type Change, neededAssets, type Outcome, resumePlan, runBibleJob } from "../jobs/bibleJob";
import { downloadsOf, jobDeps, needsSetup } from "../jobs/setup";
import { Cancelled } from "../jobs/runner";
import { openVerse } from "./bibleNav";

export const OWN_BIBLES = "NASB 2020, ESV 2007, NKJV Study Bible";
const mb = (n: number) => `${Math.max(1, Math.round(n / 1e6))} MB`;
const plural = (n: number, one: string) => `${n.toLocaleString("en")} ${one}${n === 1 ? "" : "s"}`;

export class SetupModal extends Modal {
  private abort: AbortController | null = null;
  private writing = false;
  private open_ = false;
  /** Answers a waiting confirmation with "no" when the window is closed. */
  private decline: (() => void) | null = null;
  private offWindow: () => void = () => {};
  private choice: "bsb" | "epub" = "bsb";
  private epub: { name: string; data: ArrayBuffer } | null = null;
  private greek = true;

  /** With a `plan`, the form is skipped and the plan starts at once. */
  constructor(app: App, private plugin: CatenaPlugin, private plan?: BiblePlan, private onDone?: () => void) {
    super(app);
  }

  onOpen(): void {
    this.open_ = true;
    this.modalEl.addClass("catena-setup");
    // Settings can be a window of its own: closing it must end this screen too
    const win = this.modalEl.ownerDocument.defaultView;
    const gone = () => this.close();
    win?.addEventListener("pagehide", gone);
    this.offWindow = () => win?.removeEventListener("pagehide", gone);
    if (this.plan) void this.start(this.plan);
    else if (this.plugin.pendingImport) this.showResume();
    else void this.showForm();
  }

  onClose(): void {
    if (!this.open_) return;
    this.open_ = false;
    this.offWindow();
    if (!this.writing) this.abort?.abort();
    this.decline?.();
    this.contentEl.empty();
    this.onDone?.();
  }

  private fresh(title: string): HTMLElement {
    this.titleEl.setText(title);
    this.contentEl.empty();
    return this.contentEl;
  }

  private buttons(items: { text: string; cta?: boolean; run: () => void }[]): HTMLButtonElement[] {
    const row = this.contentEl.createDiv({ cls: "modal-button-container" });
    return items.map((b) => {
      const el = row.createEl("button", { text: b.text, cls: b.cta ? "mod-cta" : "" });
      el.onclick = b.run;
      return el;
    });
  }

  // ---- form ---------------------------------------------------------------------------------

  private async showForm(error?: string): Promise<void> {
    const current = (await this.plugin.store.translations().catch(() => []))[0]?.label;
    if (!this.open_) return;
    const el = this.fresh("Set up Catena");
    if (error) el.createEl("p", { cls: "mod-warning", text: error });
    if (current) el.createEl("p", { text: `This vault already uses the ${current}. Choosing another Bible here changes the default; your notes are kept.` });

    el.createEl("h4", { text: "Default Bible" });
    const radio = (value: "bsb" | "epub", label: string, desc: string) => {
      const row = el.createEl("label", { cls: "catena-setup-option" });
      const input = row.createEl("input", { type: "radio", attr: { name: "catena-setup-bible" } });
      input.checked = this.choice === value;
      const text = row.createDiv();
      text.createDiv({ text: label });
      text.createDiv({ cls: "setting-item-description", text: desc });
      input.onchange = () => { this.choice = value; void update(); };
      return { input, text };
    };
    radio("bsb", "Berean Standard Bible", "Free, downloaded for you.");
    const own = radio("epub", "My own Bible EPUB", `Works with: ${OWN_BIBLES}. Without copy protection.`);
    const pick = own.text.createEl("button", { text: this.epub ? this.epub.name : "Choose file…" });
    const file = own.text.createEl("input", { type: "file", attr: { accept: ".epub" } });
    file.hide();
    pick.onclick = (e) => { e.preventDefault(); file.click(); };
    file.onchange = async () => {
      const f = file.files?.[0];
      if (!f) return;
      this.epub = { name: f.name, data: await f.arrayBuffer() };
      pick.setText(f.name);
      own.input.checked = true;
      this.choice = "epub";
      await update();
    };

    const greekRow = el.createEl("label", { cls: "catena-setup-option catena-setup-greek" });
    const greek = greekRow.createEl("input", { type: "checkbox" });
    greek.checked = this.greek;
    const greekText = greekRow.createDiv();
    greekText.createDiv({ text: "Greek New Testament" });
    greekText.createDiv({ cls: "setting-item-description", text: "Free, from STEP Bible (stepbible.org), CC BY 4.0." });
    greek.onchange = () => { this.greek = greek.checked; void update(); };

    const size = el.createEl("p", { cls: "setting-item-description" });
    const [go] = this.buttons([{ text: "Set up", cta: true, run: () => void this.start({ bible: this.bible(), greek: this.greek }) }]);
    const downloads = downloadsOf(this.plugin);
    const update = async () => {
      go.disabled = this.choice === "epub" && !this.epub;
      const n = await downloads.missingBytes(neededAssets(this.choice, this.greek));
      size.setText(`${n ? `Downloads about ${mb(n)}.` : "Nothing to download."} Your books stay on this computer.`);
    };
    await update();
  }

  private bible(): BibleChoice {
    return this.choice === "epub" && this.epub ? { kind: "epub", data: this.epub.data } : { kind: "bsb" };
  }

  private showResume(): void {
    const el = this.fresh("Finish importing");
    el.createEl("p", { text: "Catena was closed while it was writing to this vault. Finishing is safe: your notes are kept." });
    this.buttons([
      { text: "Later", run: () => this.close() },
      { text: "Finish now", cta: true, run: () => void this.resume() },
    ]);
  }

  private async resume(): Promise<void> {
    const plan = this.plugin.pendingImport && (await resumePlan(this.plugin.io, this.plugin.pendingImport));
    if (plan) return this.start(plan, true);
    this.choice = "epub";
    return this.showForm("The Bible file had not been copied yet. Choose it again.");
  }

  // ---- running ------------------------------------------------------------------------------

  private async start(plan: BiblePlan, resumed = false): Promise<void> {
    if (this.plugin.importRunning) {
      new Notice("Catena: another import is still running.");
      return this.close();
    }
    this.plugin.importRunning = true;
    const abort = (this.abort = new AbortController());
    let ui = this.showRunning();
    try {
      const outcome = await runBibleJob(jobDeps(this.plugin), plan, {
        signal: abort.signal,
        step: (text, done, total) => ui.step(text, done, total),
        confirm: async (change) => {
          if (resumed) return true;
          const yes = await this.confirm(change);
          if (yes) ui = this.showRunning();
          return yes;
        },
        writing: () => {
          this.writing = true;
          ui.cancel.hide();
        },
      });
      this.plugin.store.invalidate();
      if (this.open_) this.showDone(outcome);
      else new Notice(`Catena: the ${outcome.label} is ready.`);
    } catch (e) {
      if (e instanceof Cancelled) {
        if (this.open_) this.close();
        return;
      }
      console.error("Catena import:", e);
      const message = (e as Error).message;
      if (this.open_) this.showError(message, plan);
      else new Notice(`Catena: the import did not finish. ${message}`, 0);
    } finally {
      this.plugin.importRunning = false;
      this.writing = false;
      this.abort = null;
    }
  }

  private showRunning(): { step: (text: string, done: number, total: number) => void; cancel: HTMLElement } {
    const el = this.fresh("Setting up Catena");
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

  private showDone(o: Outcome): void {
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
      { text: "Open John 1", cta: true, run: () => { this.close(); void openVerse(this.plugin, "John 1:1").catch(console.error); } },
    ]);
  }

  private showError(message: string, plan: BiblePlan): void {
    const el = this.fresh("That didn't work");
    el.createEl("p", { cls: "mod-warning", text: message.charAt(0).toUpperCase() + message.slice(1) });
    if (plan.bible.kind === "epub" && !this.plugin.pendingImport) {
      el.createEl("p", { text: `Catena can read these Bible EPUBs: ${OWN_BIBLES}. You can also go back and use the free Berean Standard Bible.` });
    }
    el.createEl("p", { text: this.plugin.pendingImport ? "Some files were already written. Trying again finishes the import." : "Nothing in your vault was changed." });
    this.buttons([
      { text: "Close", run: () => this.close() },
      ...(this.plan ? [] : [{ text: "Back", run: () => void this.showForm() }]),
      { text: "Try again", cta: true, run: () => void (this.plugin.pendingImport ? this.resume() : this.start(plan)) },
    ]);
  }
}

export function openSetup(plugin: CatenaPlugin, plan?: BiblePlan, onDone?: () => void): void {
  if (!Platform.isDesktopApp) return void new Notice("Catena: set up the vault on a computer first.");
  if (plugin.importRunning) return void new Notice("Catena: another import is still running.");
  new SetupModal(plugin.app, plugin, plan, onDone).open();
}

/** At start-up: a new vault, or an import that was interrupted while writing. */
export async function offerSetup(plugin: CatenaPlugin): Promise<void> {
  if (Platform.isDesktopApp && (plugin.pendingImport || (await needsSetup(plugin)))) openSetup(plugin);
}

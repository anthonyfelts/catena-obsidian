/** The Set up Catena screen; also runs and reports a change of the default Bible. */
import { type App, Notice, Platform } from "obsidian";
import type CatenaPlugin from "../main";
import { type BibleChoice, type BiblePlan, neededAssets, resumePlan } from "../jobs/bibleJob";
import { downloadsOf, importMethod, type ImportMethod, installedUv, needsSetup, setImportMethod } from "../jobs/setup";
import { UV_INSTALL } from "../settings";
import { JobModal, mb, OWN_BIBLES } from "./JobModal";

export class SetupModal extends JobModal {
  private choice: "bsb" | "epub" = "bsb";
  private epub: { name: string; data: ArrayBuffer } | null = null;
  private greek = true;
  private method: ImportMethod = importMethod(this.app);

  /** With a `plan`, the form is skipped and the plan starts at once. */
  constructor(app: App, plugin: CatenaPlugin, private plan?: BiblePlan, onDone?: () => void) {
    super(app, plugin, onDone);
    this.hasForm = !plan;
  }

  protected begin(): void {
    if (this.plan) void this.startBible(this.plan);
    else if (this.plugin.pendingImport) this.showResume();
    else void this.showForm();
  }

  // ---- form ---------------------------------------------------------------------------------

  protected async showForm(error?: string): Promise<void> {
    const current = (await this.plugin.store.translations().catch(() => []))[0]?.label;
    if (!this.isShowing) return;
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
    greekText.createDiv({ text: "Greek New Testament and lexicon" });
    greekText.createDiv({ cls: "setting-item-description", text: "Click a Greek word to read its entry in Abbott-Smith's lexicon. Free, from STEP Bible (stepbible.org), CC BY 4.0. You can add your own BDAG later, in Settings." });
    greek.onchange = () => { this.greek = greek.checked; void update(); };

    el.createEl("h4", { text: "Import method" });
    const method = (value: ImportMethod, label: string, desc: string) => {
      const row = el.createEl("label", { cls: "catena-setup-option" });
      const input = row.createEl("input", { type: "radio", attr: { name: "catena-setup-method" } });
      input.checked = this.method === value;
      input.onchange = () => { this.method = value; void update(); };
      const text = row.createDiv();
      text.createDiv({ text: label });
      text.createDiv({ cls: "setting-item-description", text: desc });
      return text;
    };
    method("builtin", "Built in (recommended)", "Nothing to install.");
    const uvStatus = method("uv", "Python on this computer", "Faster. Needs the free program uv.").createDiv({ cls: "setting-item-description" });
    let uvFound = false;
    const checkUv = async () => {
      uvStatus.setText("Looking for uv…");
      const uv = await installedUv(this.app).catch(() => null);
      uvFound = !!uv;
      uvStatus.setText(uv ? `Found uv ${uv.version}.` : "uv was not found. ");
      if (!uv) {
        uvStatus.createEl("a", { text: "How to install it", href: UV_INSTALL });
        uvStatus.createSpan({ text: " · " });
        uvStatus.createEl("a", { text: "Check again", href: "#" }).onclick = (e) => { e.preventDefault(); void checkUv(); };
      }
      await update();
    };

    const size = el.createEl("p", { cls: "setting-item-description" });
    const [go] = this.buttons([{ text: "Set up", cta: true, run: () => { setImportMethod(this.app, this.method); void this.startBible({ bible: this.bible(), greek: this.greek }); } }]);
    const downloads = downloadsOf(this.plugin);
    const update = async () => {
      const builtIn = this.method === "builtin";
      go.disabled = (this.choice === "epub" && !this.epub) || (!builtIn && !uvFound);
      const n = await downloads.missingBytes(neededAssets(this.choice, this.greek, builtIn));
      size.setText(`${n ? `Downloads about ${mb(n)}.` : builtIn ? "Nothing to download." : ""}${builtIn ? "" : " The first time, uv also downloads its own Python."} Your books stay on this computer.`);
    };
    await checkUv();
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

  protected async resume(): Promise<void> {
    const p = this.plugin.pendingImport;
    if (p && ("book" in p || "lexicon" in p || "dictionary" in p)) return super.resume();
    const plan = p && (await resumePlan(this.plugin.io, p));
    if (plan) return this.startBible(plan, true);
    this.choice = "epub";
    return this.showForm("The Bible file had not been copied yet. Choose it again.");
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

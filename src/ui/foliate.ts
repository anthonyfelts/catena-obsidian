/**
 * Loads vendored foliate-js (pinned, see vendor/foliate-js/VERSION) and types the parts Catena
 * uses. foliate registers custom elements at module load; a plugin reload re-runs the bundle,
 * so registration is guarded: if `foliate-view` exists we reuse it, and while importing,
 * `customElements.define` skips names that are already defined.
 */
import type { Location } from "../core/types";

export interface TocItem { label: string; href: string; subitems?: TocItem[] }

export interface FoliateSection {
  id: string;
  resolveHref?(href: string): string;
  linear?: string;
  cfi?: string;
  createDocument?: () => Promise<Document>;
}

export interface FoliateBook {
  sections: FoliateSection[];
  toc?: TocItem[];
  metadata?: { title?: unknown; language?: unknown };
  loadText?(href: string): Promise<string | null> | null;
  /** Revokes the loader's object URLs. */
  destroy?(): void;
  resolveHref(href: string): { index: number; anchor: (doc: Document) => Element | Range | number | null } | null;
}

export type Anchor = Element | Range | number | ((doc: Document) => Element | Range | number | null);

export interface FoliateRenderer extends HTMLElement {
  setStyles(css: string | [string, string]): void;
  getContents(): { index: number; doc: Document }[];
  goTo(target: { index: number; anchor?: Anchor }): Promise<void>;
  scrolled: boolean;
}

export interface RelocateDetail {
  cfi: string;
  fraction?: number;
  range?: Range;
  /** From progress.js; view.js drops the renderer's own `index`. */
  section?: { current: number; total: number };
  tocItem?: { label?: string; href?: string } | null;
}

export interface SearchExcerpt { pre: string; match: string; post: string }
export interface SearchHit { cfi: string; excerpt: SearchExcerpt }
export type SearchEvent =
  | "done"
  | { progress: number }
  | { label: string; subitems: SearchHit[] }
  | SearchHit;

export interface FoliateView extends HTMLElement {
  book: FoliateBook;
  renderer: FoliateRenderer;
  lastLocation: RelocateDetail | null;
  open(file: File | Blob): Promise<void>;
  close(): void;
  init(opts: { lastLocation?: string; showTextStart?: boolean }): Promise<void>;
  goTo(target: string | number): Promise<unknown>;
  goToTextStart(): Promise<unknown>;
  getCFI(index: number, range?: Range): string;
  addAnnotation(annotation: { value: string }, remove?: boolean): Promise<unknown>;
  search(opts: { query: string; index?: number; matchCase?: boolean; matchWholeWords?: boolean }): AsyncGenerator<SearchEvent>;
  clearSearch(): void;
  prev(distance?: number): Promise<void>;
  next(distance?: number): Promise<void>;
  goLeft(): Promise<void>;
  goRight(): Promise<void>;
}

/** Re-exported for callers that pair foliate ranges with Locations. */
export type { Location };

let loading: Promise<void> | null = null;

export function ensureFoliate(): Promise<void> {
  if (["foliate-view", "foliate-paginator", "foliate-fxl"].every((n) => customElements.get(n))) return Promise.resolve();
  return (loading ??= (async () => {
    const registry = customElements;
    const define = registry.define;
    registry.define = function (name: string, ctor: CustomElementConstructor, opts?: ElementDefinitionOptions) {
      if (!registry.get(name)) define.call(registry, name, ctor, opts);
    };
    try {
      // @ts-ignore untyped vendored ES module
      await import("../../vendor/foliate-js/view.js");
      // view.js imports its renderers lazily inside open(); load them now, inside the guard
      // @ts-ignore untyped vendored ES module
      await import("../../vendor/foliate-js/paginator.js");
      // @ts-ignore untyped vendored ES module
      await import("../../vendor/foliate-js/fixed-layout.js");
    } finally {
      registry.define = define;
      loading = null;
    }
  })());
}

/** Open an EPUB for its text only, without a view. The caller calls `destroy()`. */
export async function openEpub(bytes: ArrayBuffer, name: string): Promise<FoliateBook> {
  await ensureFoliate();
  // @ts-ignore untyped vendored ES module
  const { makeBook } = await import("../../vendor/foliate-js/view.js");
  return makeBook(new File([bytes], name, { type: "application/epub+zip" })) as Promise<FoliateBook>;
}

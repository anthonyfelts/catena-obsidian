/**
 * Reference links as foliate overlay annotations. Nothing here mutates a section document:
 * each ref becomes an annotation (value = CFI) that foliate draws on its SVG overlay.
 * No Obsidian imports, so it is testable under jsdom with a stubbed view.
 */
import { domPoint, bodyOf } from "../core/location";
import type { Ref } from "../core/types";
import { isGuessed } from "../core/refsindex";

export type RefState = "certain" | "guessed" | "removed";
export type RefItem = { ref: Ref; state: RefState };
export type CatenaAnnotation = { value: string; catena: { refId: string; state: RefState; color?: string } };
export type AnnotationHost = { addAnnotation(a: CatenaAnnotation, remove?: boolean): unknown };

export function stateOf(ref: Ref, removed: boolean): RefState {
  return removed ? "removed" : isGuessed(ref) ? "guessed" : "certain";
}

/**
 * Add one annotation per resolvable ref of section `index`. Returns cfi -> ref id. Ranges are
 * resolved from the untouched DOM; the document is only read.
 */
export async function annotateSection(
  host: AnnotationHost,
  doc: Document,
  index: number,
  items: RefItem[],
  cfiFor: (index: number, range: Range) => string,
  color?: string,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const body = bodyOf(doc);
  if (!body) return out;
  const jobs: unknown[] = [];
  for (const { ref, state } of items) {
    if (ref.start.spine !== index) continue;
    const a = domPoint(body, ref.start);
    const b = domPoint(body, ref.end);
    if (!a || !b) continue;
    const range = doc.createRange();
    try {
      range.setStart(a.node, a.utf16Offset);
      range.setEnd(b.node, b.utf16Offset);
    } catch { continue; }
    if (range.collapsed) continue;
    let cfi: string;
    try { cfi = cfiFor(index, range); } catch { continue; }
    out.set(cfi, ref.id);
    jobs.push(safe(host.addAnnotation({ value: cfi, catena: { refId: ref.id, state, color } })));
  }
  await Promise.all(jobs);
  return out;
}

/** foliate's addAnnotation is async and rejects once a view is closed; never let that escape. */
function safe(p: unknown): Promise<unknown> {
  return Promise.resolve(p).catch(() => undefined);
}

/** Remove annotations. Skip this when the view is being disposed: the overlayer dies with it. */
export function clearAnnotations(host: AnnotationHost, cfis: Iterable<string>): void {
  for (const value of cfis) void safe(host.addAnnotation({ value, catena: { refId: "", state: "certain" } }, true));
}

// ---- drawing --------------------------------------------------------------------------------

const NS = "http://www.w3.org/2000/svg";
type Rects = ArrayLike<{ left: number; top: number; bottom: number; width: number }>;

/** Read the accent colour once per decorate (forces a style read, so never per draw). */
export function readAccent(): string {
  try { return getComputedStyle(document.body).getPropertyValue("--text-accent").trim() || "#1a5fb4"; } catch { return "#1a5fb4"; }
}

/** Draw function for foliate's overlayer: solid underline, dotted underline, or faint strike-through. */
export function drawerFor(state: RefState, color = "#1a5fb4"): (rects: Rects) => SVGElement {
  return (rects) => {
    const g = document.createElementNS(NS, "g");
    for (const r of Array.from(rects)) {
      if (state === "guessed") {
        const l = document.createElementNS(NS, "line");
        l.setAttribute("x1", String(r.left));
        l.setAttribute("x2", String(r.left + r.width));
        l.setAttribute("y1", String(r.bottom - 1));
        l.setAttribute("y2", String(r.bottom - 1));
        l.setAttribute("stroke", color);
        l.setAttribute("stroke-width", "1.5");
        l.setAttribute("stroke-dasharray", "1.5 2.5");
        g.append(l);
      } else {
        const el = document.createElementNS(NS, "rect");
        el.setAttribute("x", String(r.left));
        el.setAttribute("y", String(state === "removed" ? (r.top + r.bottom) / 2 : r.bottom - 1.5));
        el.setAttribute("width", String(r.width));
        el.setAttribute("height", state === "removed" ? "1" : "1.5");
        el.setAttribute("fill", color);
        if (state === "removed") el.setAttribute("opacity", "0.35");
        g.append(el);
      }
    }
    return g;
  };
}

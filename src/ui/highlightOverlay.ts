/**
 * Highlights as foliate overlay annotations (no Obsidian imports; testable under jsdom).
 *
 * foliate's Overlayer keys drawings by annotation value and view.addAnnotation resolves that value
 * with resolveNavigation, so it must be a CFI. A reference link (readerRefs) uses the plain CFI;
 * a highlight uses the same CFI with a space after "epubcfi(": foliate's isCFI regex still matches,
 * and its CFI tokenizer trims the inner string, so it resolves to the identical range — but the
 * Overlayer key differs, so a highlight and a reference over the same text never replace each other.
 */
import type { Location } from "../core/types";
import type { HighlightColor } from "../settings";

/** Swatch order in the reader's colour menus. */
export const HIGHLIGHT_COLORS: HighlightColor[] = ["yellow", "orange", "green", "blue", "pink", "purple", "grey"];

const HL_PREFIX = "epubcfi( ";

export function highlightValue(cfi: string): string {
  return isHighlightValue(cfi) ? cfi : cfi.replace(/^epubcfi\(\s*/, HL_PREFIX);
}

export function isHighlightValue(value: string): boolean {
  return typeof value === "string" && value.startsWith(HL_PREFIX);
}

export type HlAnnotation = { value: string; catenaHl: { id: string; color: string } };

/** Frontmatter colour name → CSS colour from settings; CSS colours pass through; else yellow. */
export function colorOf(name: string, colors: Record<string, string>): string {
  if (Object.prototype.hasOwnProperty.call(colors, name)) return colors[name];
  if (/^(#[0-9a-f]{3,8}|rgba?\(|hsla?\()/i.test(name)) return name;
  return colors.yellow ?? "#fff3a3";
}

const NS = "http://www.w3.org/2000/svg";
type Rects = ArrayLike<{ left: number; top: number; bottom: number; width: number }>;

/**
 * Translucent filled rects that sit behind the text: blended with multiply on light pages (dark
 * letters stay dark) and screen on dark pages (light letters stay light), so only the page tints.
 * foliate's Overlayer is a separate SVG layer over the page, so the blend is set on that layer too
 * (just after foliate appends the group) — a group's own blend only reaches inside its SVG.
 */
export function drawHighlight(color: string, dark = false): (rects: Rects) => SVGElement {
  const mode = dark ? "screen" : "multiply";
  return (rects) => {
    const g = document.createElementNS(NS, "g");
    g.setAttribute("fill", color);
    g.setAttribute("fill-opacity", "0.45");
    g.style.mixBlendMode = mode;
    queueMicrotask(() => {
      const layer = g.ownerSVGElement;
      if (layer) layer.style.mixBlendMode = mode;
    });
    for (const r of Array.from(rects)) {
      const el = document.createElementNS(NS, "rect");
      el.setAttribute("x", String(r.left));
      el.setAttribute("y", String(r.top));
      el.setAttribute("width", String(r.width));
      el.setAttribute("height", String(r.bottom - r.top));
      g.append(el);
    }
    return g;
  };
}

/**
 * The part of a highlight inside section `index`: its own start/end where they fall in the
 * section, otherwise "start"/"end" of the section body. Null when the section is outside it.
 */
export function sectionSpan(
  start: Location, end: Location, index: number,
): { start: Location | "start"; end: Location | "end" } | null {
  if (index < start.spine || index > end.spine) return null;
  return { start: index === start.spine ? start : "start", end: index === end.spine ? end : "end" };
}

/** Pure point-in-rect hit testing over per-ref client rect lists (a ref spanning lines has several). */
export type Rect = { left: number; top: number; right: number; bottom: number };
export type HitEntry = { id: string; rects: Rect[] };
export type Hit = { id: string; rect: Rect };

/** Topmost (last-added) entry containing the point; same edge rules as foliate's Overlayer.hitTest. */
export function hitTest(entries: HitEntry[], x: number, y: number): Hit | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    for (const r of entries[i].rects) {
      if (r.top <= y && r.left <= x && r.bottom > y && r.right > x) return { id: entries[i].id, rect: r };
    }
  }
  return null;
}

export type HitLayer<N extends string> = { name: N; entries: HitEntry[] };

/**
 * Hit across layers in priority order: the first layer with an entry under the point wins,
 * regardless of which layer foliate drew last (highlights are listed before reference links).
 */
export function layerAt<N extends string>(layers: HitLayer<N>[], x: number, y: number): { name: N; hit: Hit } | null {
  for (const l of layers) {
    const hit = hitTest(l.entries, x, y);
    if (hit) return { name: l.name, hit };
  }
  return null;
}

/** Ids of every entry containing the point, topmost (last-added) first. */
export function hitsAt(entries: HitEntry[], x: number, y: number): string[] {
  const out: string[] = [];
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i].rects.some((r) => r.top <= y && r.left <= x && r.bottom > y && r.right > x)) out.push(entries[i].id);
  }
  return out;
}

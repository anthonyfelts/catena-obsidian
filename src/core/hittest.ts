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

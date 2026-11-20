/** Font size percentage from user input, or null when not a number in 50..300. */
export function parseFontSize(v: string): number | null {
  if (v.trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 50 && n <= 300 ? n : null;
}

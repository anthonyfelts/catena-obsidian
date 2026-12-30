/** `all` in the user's saved order; anything the saved order doesn't name follows in the usual order. */
export function ordered<T extends string>(all: readonly T[], saved: readonly string[] | undefined): T[] {
  const first = all.filter((x) => saved?.includes(x)).sort((a, b) => saved!.indexOf(a) - saved!.indexOf(b));
  return [...first, ...all.filter((x) => !first.includes(x))];
}

/**
 * Minimal Bases view (Obsidian 1.9+ `.base` YAML, see help.obsidian.md/bases/syntax): a global
 * `filters` block and one table view whose `order` lists the columns, using `note.` prefixed
 * frontmatter properties. Created only if absent, never overwritten.
 */
export const ALL_HIGHLIGHTS_BASE_TEXT = `filters:
  and:
    - file.inFolder("Highlights")
    - note.type == "highlight"
views:
  - type: table
    name: All highlights
    order:
      - note.book
      - note.color
      - note.origin
      - note.created
      - note.status
`;

let inflight: Promise<void> | null = null;

/**
 * Create the base at most once per vault: concurrent calls share one in-flight promise, and once
 * it has been created (or found to exist) `basesCreated` is recorded so a base the owner later
 * deletes is not recreated.
 */
export function createBaseOnce(
  state: { basesCreated?: boolean },
  writer: { createHighlightsBase(text: string): Promise<boolean> },
  save: () => Promise<void>,
): Promise<void> {
  if (state.basesCreated) return Promise.resolve();
  if (inflight) return inflight;
  const p = (async () => {
    await writer.createHighlightsBase(ALL_HIGHLIGHTS_BASE_TEXT);
    state.basesCreated = true;
    await save();
  })().finally(() => {
    if (inflight === p) inflight = null;
  });
  inflight = p;
  return p;
}

/**
 * Highlight-note structure, shared by the writer (highlight.ts) and the write guard (store.ts) so the
 * two can never disagree about where frontmatter, `## Kindle note` and `## Notes` are.
 */
export const FM_RE = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;
export const KINDLE_RE = /^## Kindle note[ \t]*$/m;
export const NOTES_RE = /^## Notes[ \t]*$/m;

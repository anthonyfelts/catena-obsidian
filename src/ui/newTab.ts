/** Command-click (Ctrl on Windows and Linux) opens a link in a new tab, as in a browser. */
export const wantsNewTab = (e: MouseEvent): boolean => e.metaKey || e.ctrlKey;

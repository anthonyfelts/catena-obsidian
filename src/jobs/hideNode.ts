// Must be imported before Pyodide: Obsidian's workers expose Node's `process`, and Pyodide would
// then load itself as if it were running in Node, and fail.
const scope = globalThis as { process?: unknown };
try { delete scope.process; } catch { /* not deletable: hidden below */ }
if (scope.process !== undefined) Object.defineProperty(scope, "process", { value: undefined, configurable: true, writable: true });
export {};

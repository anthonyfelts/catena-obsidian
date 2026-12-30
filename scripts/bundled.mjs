// esbuild plugin for what the plugin carries besides its own code: the background worker (with
// Pyodide's JavaScript) and the Python importer from tools/catena_tools.
import esbuild from "esbuild";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const importerDir = path.join(repo, "tools", "catena_tools");

function importer() {
  const files = {};
  for (const n of fs.readdirSync(importerDir).sort()) if (n.endsWith(".py")) files[n] = fs.readFileSync(path.join(importerDir, n), "utf8");
  const release = /^version\s*=\s*"([^"]+)"/m.exec(fs.readFileSync(path.join(repo, "tools", "pyproject.toml"), "utf8"))[1];
  const hash = createHash("sha256").update(JSON.stringify(files)).digest("hex").slice(0, 12);
  const requirements = fs.readFileSync(path.join(repo, "tools", "requirements.txt"), "utf8");
  return { version: `${release}+${hash}`, files, requirements };
}

async function worker(minify) {
  const r = await esbuild.build({
    entryPoints: [path.join(repo, "src", "jobs", "worker.ts")],
    bundle: true, write: false, format: "esm", target: "es2022", minify,
    external: ["node:*", "ws"], // only reached when Pyodide runs in Node, which hideNode.ts prevents
    logLevel: "error",
  });
  return r.outputFiles[0].text;
}

export const bundled = (minify) => ({
  name: "catena-bundled",
  setup(build) {
    build.onResolve({ filter: /^virtual:catena-/ }, (a) => ({ path: a.path, namespace: "catena-bundled" }));
    build.onLoad({ filter: /.*/, namespace: "catena-bundled" }, async (a) => ({
      contents: `export default ${JSON.stringify(a.path.endsWith("worker") ? await worker(minify) : importer())};`,
      loader: "js",
      watchFiles: [path.join(repo, "tools", "requirements.txt")],
      watchDirs: [importerDir, path.join(repo, "src", "jobs")],
    }));
  },
});

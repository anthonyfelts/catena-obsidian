// The licenses that must go with every copy of main.js, as a comment for the top of that file:
// Obsidian installs only main.js, manifest.json and styles.css.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(repo, f), "utf8").replace(/\r\n/g, "\n").trim();

export function notices() {
  const included = /^## Included in the plugin\n([\s\S]*?)(?=^## )/m.exec(read("THIRD-PARTY-NOTICES.md"))?.[1];
  for (const name of ["foliate-js", "zip.js", "fflate", "Pyodide"]) {
    if (!included?.includes(`### ${name}\n`)) throw new Error(`THIRD-PARTY-NOTICES.md: no "${name}" under "Included in the plugin"`);
  }
  const text = [
    "Catena, https://github.com/anthonyfelts/catena-obsidian",
    read("LICENSE"),
    "Catena includes the work of others:",
    included.replace(/^```\n/gm, "").replace(/^### /gm, "--- ").trim(),
  ].join("\n\n");
  if (text.includes("*/")) throw new Error("the license notices would end the comment early");
  return `/*!\n${text}\n*/`;
}

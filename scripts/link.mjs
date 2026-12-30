// Symlink this repo into the vault as .obsidian/plugins/catena.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const saved = path.join(repo, ".catena-vault"); // written by tools/setup.sh
const vault = process.env.CATENA_VAULT || (fs.existsSync(saved) ? fs.readFileSync(saved, "utf8").trim() : "");
if (!vault) fail("which vault? Set CATENA_VAULT, or run tools/setup.sh <vault> once to save it");
const plugins = path.join(vault, ".obsidian", "plugins");
const target = path.join(plugins, "catena");

function fail(msg) {
  console.error(`link: ${msg}`);
  process.exit(1);
}

if (!fs.existsSync(vault)) fail(`vault not found: ${vault}`);
fs.mkdirSync(plugins, { recursive: true });

let st = null;
try {
  st = fs.lstatSync(target);
} catch (e) {
  if (e.code !== "ENOENT") throw e;
}

if (st) {
  if (!st.isSymbolicLink()) fail(`${target} exists and is not a symlink; refusing to touch it`);
  const dest = path.resolve(plugins, fs.readlinkSync(target));
  if (dest === repo) {
    console.log(`link: already linked: ${target} -> ${repo}`);
    process.exit(0);
  }
  fail(`${target} is a link to ${dest}, not ${repo}; refusing to replace it`);
}

fs.symlinkSync(repo, target, "dir");
console.log(`link: ${target} -> ${repo}`);

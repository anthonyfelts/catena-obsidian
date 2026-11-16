// Symlink this repo into the vault as .obsidian/plugins/catena.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const vault = process.env.CATENA_VAULT || "/Users/aefelts/logos-vault/logos-vault";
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

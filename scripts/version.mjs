// One version number for the plugin and the importer.
//   node scripts/version.mjs 0.2.0          set it everywhere
//   node scripts/version.mjs --check [tag]  fail unless it is the same everywhere (and equals the tag)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const VERSION = /^\d+\.\d+\.\d+$/;

/** Where the number is written: the text before and after it. */
const PLACES = [
  ["manifest.json", /("version":\s*")([^"]+)(")/],
  ["package.json", /("version":\s*")([^"]+)(")/],
  ["package-lock.json", /("version":\s*")([^"]+)(")/],
  ["package-lock.json", /("packages":\s*\{\s*"":\s*\{[^}]*?"version":\s*")([^"]+)(")/],
  ["tools/pyproject.toml", /(^version = ")([^"]+)(")/m],
  ["tools/catena_tools/__init__.py", /(^__version__ = ")([^"]+)(")/m],
];

const [arg, tag] = process.argv.slice(2);
if (arg === "--check") {
  const found = PLACES.map(([f, re]) => [f, re.exec(read(f))?.[2]]);
  const version = found[0][1];
  const wrong = found.filter(([, v]) => v !== version).map(([f, v]) => `${f} says ${v}`);
  if (!VERSION.test(version)) wrong.push(`${version} is not a version like 0.2.0`);
  if (tag !== undefined && tag !== version) wrong.push(`the tag is ${tag}`);
  const minApp = JSON.parse(read("manifest.json")).minAppVersion;
  if (JSON.parse(read("versions.json"))[version] !== minApp) wrong.push(`versions.json has no "${version}": "${minApp}"`);
  if (wrong.length) {
    console.error(`manifest.json says ${version}, but ${wrong.join("; ")}`);
    process.exit(1);
  }
  console.log(version);
} else if (VERSION.test(arg ?? "")) {
  for (const [f, re] of PLACES) {
    const text = read(f);
    if (!re.test(text)) throw new Error(`no version found in ${f}`);
    fs.writeFileSync(path.join(root, f), text.replace(re, (_, a, _old, b) => a + arg + b));
  }
  // Obsidian offers people with an older app the newest version listed here that they can run
  const versions = { ...JSON.parse(read("versions.json")), [arg]: JSON.parse(read("manifest.json")).minAppVersion };
  fs.writeFileSync(path.join(root, "versions.json"), `${JSON.stringify(versions, null, 2)}\n`);
  console.log(`version ${arg}`);
} else {
  console.error("usage: node scripts/version.mjs <x.y.z> | --check [tag]");
  process.exit(2);
}

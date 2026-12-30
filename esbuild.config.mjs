import esbuild from "esbuild";
import process from "node:process";
import builtins from "builtin-modules";
import { bundled } from "./scripts/bundled.mjs";
import { notices } from "./scripts/notices.mjs";

const prod = process.argv[2] === "production";

// foliate-js's pdf.js uses top-level await and import.meta (needs ESM output); Catena
// reads EPUBs only, so the PDF backend is replaced with a stub.
const stubFoliatePdf = {
  name: "stub-foliate-pdf",
  setup(build) {
    build.onResolve({ filter: /(^|\/)pdf\.js$/ }, (args) =>
      args.importer.includes("vendor/foliate-js") ? { path: args.path, namespace: "stub-pdf" } : null);
    build.onLoad({ filter: /.*/, namespace: "stub-pdf" }, () => ({
      contents: "export const makePDF = () => { throw new Error('PDF is not supported'); };",
      loader: "js",
    }));
  },
};

const ctx = await esbuild.context({
  plugins: [stubFoliatePdf, bundled(prod)],
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: [
    "obsidian",
    "electron",
    "@codemirror/autocomplete",
    "@codemirror/collab",
    "@codemirror/commands",
    "@codemirror/language",
    "@codemirror/lint",
    "@codemirror/search",
    "@codemirror/state",
    "@codemirror/view",
    "@lezer/common",
    "@lezer/highlight",
    "@lezer/lr",
    ...builtins,
  ],
  banner: { js: notices() },
  format: "cjs",
  target: "es2020",
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  minify: prod,
  outfile: process.env.CATENA_OUT || "main.js", // CATENA_OUT: build without touching the installed plugin
});

if (prod) {
  await ctx.rebuild();
  await ctx.dispose();
} else {
  await ctx.watch();
}

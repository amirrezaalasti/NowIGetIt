// Bundles the video engine: the stage page (public/studio) and the Node tools (dist/studio).
import { build } from "esbuild";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "src/studio");
const web = path.join(root, "public/studio");
const node = path.join(root, "dist/studio");

await Promise.all([rm(web, { recursive: true, force: true }), rm(node, { recursive: true, force: true })]);
await Promise.all([mkdir(web, { recursive: true }), mkdir(node, { recursive: true })]);

const browser = {
  bundle: true,
  minify: true,
  format: "iife",
  target: "chrome110",
  absWorkingDir: root,
  logLevel: "warning",
  legalComments: "none",
};

await Promise.all([
  build({
    ...browser,
    entryPoints: { player: path.join(src, "runtime/page.ts"), export: path.join(src, "runtime/export.ts") },
    outdir: web,
    assetNames: "fonts/[name]",
    // Every browser that can run this supports woff2.
    loader: { ".woff2": "file", ".woff": "empty", ".ttf": "empty" },
  }),
  build({
    ...browser,
    stdin: { contents: 'import * as THREE from "three"; globalThis.THREE = THREE;', resolveDir: root },
    outfile: path.join(web, "three-global.js"),
  }),
  build({
    entryPoints: { cli: path.join(src, "node/cli.ts"), mcp: path.join(src, "node/mcp.ts") },
    outdir: node,
    outExtension: { ".js": ".mjs" },
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node20",
    absWorkingDir: root,
    logLevel: "warning",
    external: ["playwright-core"],
    banner: { js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);' },
  }),
  cp(path.join(src, "runtime/stage.html"), path.join(web, "stage.html")),
  pictures(),
]);

/** One small SVG per drawing, so a video only loads the ones it uses. */
async function pictures() {
  const set = path.join(root, "node_modules/@iconify-json/fluent-emoji-flat");
  const [chars, icons, list] = await Promise.all([
    readFile(path.join(set, "chars.json"), "utf8").then(JSON.parse),
    readFile(path.join(set, "icons.json"), "utf8").then((t) => JSON.parse(t).icons),
    readFile(path.join(src, "picture-codes.ts"), "utf8"),
  ]);
  const out = path.join(web, "pictures");
  await mkdir(out, { recursive: true });
  const codes = JSON.parse(list.match(/"[^"]+"/)[0]).split(" ");
  await Promise.all(codes.map((c) => writeFile(path.join(out, `${c}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${icons[chars[c]].body}</svg>`)));
}

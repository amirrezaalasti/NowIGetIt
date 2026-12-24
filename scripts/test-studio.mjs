// Bundles and runs the video engine's unit tests: npm run test:studio
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import path from "node:path";

const out = await mkdtemp(path.resolve("node_modules/.studio-tests-"));
const dir = "src/studio/tests";
const files = (await readdir(dir)).filter((f) => f.endsWith(".test.ts"));
await build({ entryPoints: files.map((f) => path.join(dir, f)), outdir: out, bundle: true, platform: "node", format: "esm", outExtension: { ".js": ".mjs" }, external: ["playwright-core", "mediabunny", "@mediabunny/aac-encoder"], logLevel: "warning", banner: { js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);' } });
const run = spawnSync(process.execPath, ["--test", ...files.map((f) => path.join(out, f.replace(/\.ts$/, ".mjs")))], { stdio: "inherit" });
await rm(out, { recursive: true, force: true });
process.exitCode = run.status ?? 1;

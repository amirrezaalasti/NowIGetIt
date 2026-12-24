// Rewrites src/studio/picture-codes.ts after updating @iconify-json/fluent-emoji-flat.
import { readFile, writeFile } from "node:fs/promises";

const chars = JSON.parse(await readFile("node_modules/@iconify-json/fluent-emoji-flat/chars.json", "utf8"));
const tone = /-1f3f[b-f]/;
const codes = Object.keys(chars).filter((c) => !tone.test(c)).sort();
await writeFile(
  "src/studio/picture-codes.ts",
  `/** Written by scripts/list-pictures.mjs. Do not edit by hand. */\nexport const PICTURE_CODES =\n  ${JSON.stringify(codes.join(" "))};\n`,
);
console.log(`${codes.length} pictures`);

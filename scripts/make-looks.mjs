// Draws the theme thumbnails in public/looks with the engine itself, and large
// versions in public/looks/large for the front page.
// (sharp comes with Next.) Run after changing a theme: npm run build:studio && node scripts/make-looks.mjs
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";

const themes = JSON.parse(`[${(await readFile("src/studio/spec.ts", "utf8")).match(/THEMES = \[([^\]]+)\]/)[1]}]`);
const spec = (theme) => ({
  title: theme,
  theme,
  captions: false,
  scenes: [
    {
      id: "a",
      title: "Why is the sky blue?",
      beats: [{ id: "b", say: "Sunlight meets the air." }],
      blocks: [
        {
          id: "d",
          type: "scene2d",
          objects: [
            { id: "air", kind: "circle", radius: 2, position: [6, 0], color: "sky" },
            { id: "earth", kind: "picture", picture: "🌍", size: 2.7, position: [6, 0] },
            { id: "sun", kind: "picture", picture: "☀️", size: 2.6, position: [-1.4, 0] },
            { id: "light", kind: "curve", x: "0.4 + u*3.4", y: "0.38*sin(u*4*pi)", u: [0, 1], color: "accent", thickness: 0.11 },
            { id: "blue", kind: "arrow", position: [4.6, 1.7], to: [3.4, 2.6], color: "sky" },
            { id: "red", kind: "arrow", position: [4.6, -1.7], to: [3.4, -2.6], color: "hot" },
          ],
        },
      ],
    },
  ],
});

const draw = (theme) =>
  new Promise((resolve, reject) => {
    void mkdtemp(path.join(os.tmpdir(), "look-")).then((out) => {
      const child = spawn(process.execPath, ["dist/studio/cli.mjs", "stills"], { stdio: ["pipe", "pipe", "inherit"] });
      let text = "";
      child.stdout.on("data", (d) => (text += d));
      child.on("close", async (code) => {
        const last = text.trim().split("\n").map((l) => JSON.parse(l)).pop();
        if (code || last.event === "error") return reject(new Error(last?.message ?? theme));
        const picture = sharp(last.stills[0].file);
        await picture.clone().resize(853).jpeg({ quality: 88 }).toFile(`public/looks/${theme}.jpg`);
        await picture.clone().resize(1600).webp({ quality: 82 }).toFile(`public/looks/large/${theme}.webp`);
        await rm(out, { recursive: true });
        resolve();
      });
      child.stdin.end(JSON.stringify({ spec: spec(theme), out, format: "png", resolution: "1080p" }));
    });
  });

await mkdir("public/looks/large", { recursive: true });
for (let i = 0; i < themes.length; i += 3) await Promise.all(themes.slice(i, i + 3).map(draw));
console.log(`${themes.length} looks drawn`);

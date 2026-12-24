/** Draws a video with headless Chromium and encodes it with ffmpeg. */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser, BrowserContext, Page } from "playwright-core";
import { termPlaces } from "../plain";
import type { Scene, VideoSpec } from "../spec";
import { beatKey, buildTimeline, toSrt, type Timeline, type VoiceTimings } from "../timeline";
import type { LayoutIssue, Player } from "../runtime/player";

export type VoiceFiles = Record<string, { path: string; seconds: number }>;
export type RenderInput = { spec: VideoSpec; voice?: VoiceFiles; assets?: Record<string, string> };
export type Progress = (p: { stage: "scene" | "join"; scene?: string; done: number; total: number; cached?: boolean }) => void;

const ORIGIN = "http://stage.local";
export const FPS = 30;
export const HEIGHTS = { "480p": 480, "720p": 720, "1080p": 1080 } as const;
export type Resolution = keyof typeof HEIGHTS;

const TYPES: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
};

/** public/studio, found from the bundled CLI, the repo root, or an override. */
export function stageDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const tried = [process.env.STUDIO_STAGE_DIR, path.resolve(here, "../../public/studio"), path.resolve("public/studio")].filter((d): d is string => Boolean(d));
  const found = tried.find((d) => existsSync(path.join(d, "stage.html")));
  if (!found) throw new Error("The studio stage is not built. Run: npm run build:studio");
  return found;
}

function cachedBrowser(): string | undefined {
  const root =
    process.env.PLAYWRIGHT_BROWSERS_PATH ||
    (process.platform === "darwin" ? path.join(os.homedir(), "Library/Caches/ms-playwright") : path.join(os.homedir(), ".cache/ms-playwright"));
  if (!existsSync(root)) return undefined;
  const builds = readdirSync(root)
    .filter((d) => d.startsWith("chromium_headless_shell-"))
    .sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]));
  for (const build of builds) {
    for (const sub of readdirSync(path.join(root, build))) {
      for (const name of ["chrome-headless-shell", "headless_shell"]) {
        const file = path.join(root, build, sub, name);
        if (existsSync(file)) return file;
      }
    }
  }
  return undefined;
}

export async function launch(): Promise<Browser> {
  const { chromium } = await import("playwright-core");
  const args = [
    "--force-color-profile=srgb",
    "--font-render-hinting=none",
    "--disable-lcd-text",
    "--hide-scrollbars",
    ...(process.platform === "darwin" ? ["--use-angle=metal"] : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]),
  ];
  const explicit = process.env.STUDIO_CHROMIUM?.trim() || cachedBrowser();
  const attempts = [...(explicit ? [{ executablePath: explicit }] : []), {}, { channel: "chrome" as const }];
  let last: unknown;
  for (const options of attempts) {
    try {
      return await chromium.launch({ args, ...options });
    } catch (err) {
      last = err;
    }
  }
  throw new Error(`No browser to render with. Run: npx playwright-core install chromium-headless-shell\n${(last as Error)?.message?.split("\n")[0] ?? ""}`);
}

/**
 * Opens the stage with the network shut. Only the engine's own files and the
 * project's own assets are answered; everything else is refused, so nothing in
 * a video can reach this machine's network.
 */
async function openStage(browser: Browser, input: RenderInput, size: { width: number; height: number; scale: number }): Promise<{ page: Page; context: BrowserContext }> {
  const dir = stageDir();
  const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale, serviceWorkers: "block" });
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.protocol === "data:" || url.protocol === "blob:") return route.continue();
    if (url.origin !== ORIGIN) return route.abort();
    const name = decodeURIComponent(url.pathname);
    const asset = name.startsWith("/assets/") ? input.assets?.[name.slice("/assets/".length)] : undefined;
    const file = asset ?? path.join(dir, path.normalize(name));
    if (!asset && !file.startsWith(dir + path.sep)) return route.abort();
    try {
      await route.fulfill({ body: await readFile(file), contentType: TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream" });
    } catch {
      await route.abort();
    }
  });
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  await page.goto(`${ORIGIN}/stage.html`);
  return { page, context };
}

declare const window: { studio: Player };

async function loadSpec(page: Page, input: RenderInput) {
  const voice: VoiceTimings = Object.fromEntries(Object.entries(input.voice ?? {}).map(([k, v]) => [k, v.seconds]));
  const assets = Object.fromEntries(Object.keys(input.assets ?? {}).map((id) => [id, `${ORIGIN}/assets/${encodeURIComponent(id)}`]));
  await page.evaluate((m) => void window.studio.load(m), { spec: input.spec, voice, assets });
}

const STAGE: Record<VideoSpec["aspect"], [number, number]> = { "16:9": [1920, 1080], "9:16": [1080, 1920], "1:1": [1080, 1080] };
function sizeFor(spec: VideoSpec, resolution: Resolution) {
  const [width, height] = STAGE[spec.aspect];
  return { width, height, scale: HEIGHTS[resolution] / Math.min(width, height) };
}

export type Still = { scene: string; beat?: string; t: number; image: Buffer };

/**
 * One picture per beat, taken just before the beat ends, plus what does not
 * fit. This is what a model or a person looks at before paying for a render.
 */
export async function stills(input: RenderInput, options: { scenes?: string[]; at?: number[]; resolution?: Resolution; perBeat?: boolean; format?: "png" | "jpeg" } = {}): Promise<{ stills: Still[]; layout: LayoutIssue[]; timeline: Timeline }> {
  const only = options.scenes?.length ? new Set(options.scenes) : null;
  const spec = only ? { ...input.spec, scenes: input.spec.scenes.filter((s) => only.has(s.id)) } : input.spec;
  if (!spec.scenes.length) throw new Error(`no such scene: ${options.scenes?.join(", ")}`);
  const timeline = buildTimeline(spec, Object.fromEntries(Object.entries(input.voice ?? {}).map(([k, v]) => [k, v.seconds])));
  const shots = options.at?.length
    ? options.at.map((t) => ({ scene: [...timeline.scenes].reverse().find((s) => t >= s.start)?.id ?? spec.scenes[0].id, beat: undefined as string | undefined, t: Math.min(t, timeline.duration - 0.05) }))
    : timeline.scenes.flatMap((s) =>
        (options.perBeat === false ? s.beats.slice(-1) : s.beats).map((b) => ({ scene: s.id, beat: b.id as string | undefined, t: s.start + Math.min(b.end - 0.3, s.duration - 0.45) })),
      );
  const browser = await launch();
  try {
    const { page } = await openStage(browser, input, sizeFor(spec, options.resolution ?? "480p"));
    await loadSpec(page, { ...input, spec });
    const layout = await page.evaluate(() => window.studio.inspect());
    const out: Still[] = [];
    for (const shot of shots) {
      await page.evaluate((t) => window.studio.seek(t), shot.t);
      out.push({ ...shot, image: await page.screenshot(options.format === "jpeg" ? { type: "jpeg", quality: 82 } : { type: "png" }) });
    }
    return { stills: out, layout, timeline };
  } finally {
    await browser.close();
  }
}

/** What does not fit, without taking pictures. */
export async function inspect(input: RenderInput): Promise<LayoutIssue[]> {
  const browser = await launch();
  try {
    const { page } = await openStage(browser, input, { ...sizeFor(input.spec, "480p"), scale: 0.25 });
    await loadSpec(page, input);
    return await page.evaluate(() => window.studio.inspect());
  } finally {
    await browser.close();
  }
}

export function run(cmd: string, args: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    const out: Buffer[] = [];
    let err = "";
    child.stdout.on("data", (d: Buffer) => out.push(d));
    child.stderr.on("data", (d: Buffer) => (err = (err + d).slice(-3000)));
    child.on("error", (e: NodeJS.ErrnoException) => reject(e.code === "ENOENT" ? new Error(`${cmd} is not installed`) : e));
    child.on("close", (code) => (code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(`${cmd} failed: ${err.trim().split("\n").slice(-4).join("\n")}`))));
  });
}

function encoder(file: string, fps: number) {
  const child = spawn(
    "ffmpeg",
    ["-y", "-loglevel", "error", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", String(fps), "-i", "-", "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2:in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-g", String(fps * 2), "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-video_track_timescale", "15360", file],
    { stdio: ["pipe", "ignore", "pipe"] },
  );
  let err = "";
  child.stderr.on("data", (d: Buffer) => (err = (err + d).slice(-2000)));
  child.stdin.on("error", () => undefined);
  const closed = new Promise<void>((resolve, reject) => {
    child.on("error", (e: NodeJS.ErrnoException) => reject(e.code === "ENOENT" ? new Error("ffmpeg is not installed") : e));
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg failed: ${err.trim()}`))));
  });
  closed.catch(() => undefined);
  return {
    write: (frame: Buffer) => new Promise<void>((resolve, reject) => child.stdin.write(frame, (e) => (e ? closed.then(() => reject(e), reject) : resolve()))),
    finish: () => (child.stdin.end(), closed),
    abort: () => child.kill("SIGKILL"),
  };
}

let engineHash: Promise<string> | null = null;
/** Changes whenever the engine would draw differently. */
const engineVersion = () =>
  (engineHash ??= Promise.all(["player.js", "player.css"].map((f) => readFile(path.join(stageDir(), f)))).then((files) => {
    const hash = createHash("sha256");
    files.forEach((f) => hash.update(f));
    return hash.digest("hex").slice(0, 16);
  }));

async function clipKey(input: RenderInput, scene: Scene, frames: number, resolution: Resolution): Promise<string> {
  const { spec } = input;
  const used = scene.blocks.flatMap((b) => (b.type === "image" ? [b.asset] : []));
  const assets = await Promise.all(used.map(async (id) => [id, input.assets?.[id] ? createHash("sha256").update(await readFile(input.assets[id])).digest("hex") : ""]));
  const timing = scene.beats.map((b) => input.voice?.[beatKey(scene.id, b.id)]?.seconds ?? null);
  // Claims are left out on purpose: confirming a fact must not redraw a scene.
  const drawn = { ...scene, claims: undefined };
  const terms = termPlaces(spec).filter((x) => x.scene === scene.id);
  return createHash("sha256")
    .update(JSON.stringify([await engineVersion(), spec.theme, spec.colors, spec.aspect, spec.language, spec.captions, terms, drawn, timing, assets, frames, FPS, resolution]))
    .digest("hex")
    .slice(0, 32);
}

/** The scene itself is wrong, so drawing it again would not help. */
class SceneError extends Error {}

/** Chromium drawing 1080p needs about half a gigabyte a page, and containers have limits the core count does not show. */
function pagesAtOnce(): number {
  const memory = Math.min(os.totalmem(), process.constrainedMemory?.() || Infinity) / 2 ** 30;
  return Math.max(1, Math.min(4, Math.floor(os.availableParallelism() / 3), Math.floor((memory - 0.8) / 0.6)));
}

async function drawClip(browser: Browser, input: RenderInput, scene: Scene, frames: number, resolution: Resolution, file: string) {
  // Only the words first spoken here, so an earlier mention still counts.
  const here = new Set(termPlaces(input.spec).filter((x) => x.scene === scene.id).map((x) => x.term));
  const spec = { ...input.spec, terms: input.spec.terms.filter((x) => here.has(x.term)), scenes: [scene] };
  const size = sizeFor(spec, resolution);
  const { page, context } = await openStage(browser, input, { ...size, scale: 1 });
  const video = encoder(file, FPS);
  try {
    await loadSpec(page, { ...input, spec });
    const cdp = await context.newCDPSession(page);
    // Raw captures ignore a device scale below 1, so ask for the size outright.
    const clip = { x: 0, y: 0, width: size.width, height: size.height, scale: size.scale };
    let frame: Buffer | null = null;
    let sameUntil = -1;
    for (let k = 0; k < frames; k += 1) {
      const t = k / FPS;
      if (!frame || t >= sameUntil) {
        sameUntil = await page.evaluate(async (at) => {
          await window.studio.seek(at);
          return window.studio.nextChange(at);
        }, t);
        const shot = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 95, clip });
        frame = Buffer.from(shot.data, "base64");
      }
      await video.write(frame);
    }
    const broken = await page.evaluate(() => window.studio.broken());
    if (broken) throw new SceneError(`scene ${scene.id}${broken.block ? `, ${broken.block}` : ""}: ${broken.message}`);
    await video.finish();
  } catch (err) {
    video.abort();
    throw err;
  } finally {
    await context.close();
  }
}

/** Lays every line on one track at its exact time, so audio cannot drift from the picture. */
async function mixVoice(input: RenderInput, timeline: Timeline, file: string): Promise<boolean> {
  const lines = timeline.scenes.flatMap((scene) =>
    scene.beats.flatMap((beat) => {
      const voice = input.voice?.[beatKey(scene.id, beat.id)];
      return voice ? [{ at: scene.start + beat.start, path: voice.path }] : [];
    }),
  );
  if (!lines.length) return false;
  const rate = 48_000;
  const track = new Int16Array(Math.ceil(timeline.duration * rate));
  const queue = [...lines];
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let line = queue.shift(); line; line = queue.shift()) {
        const raw = await run("ffmpeg", ["-loglevel", "error", "-i", line.path, "-f", "s16le", "-ac", "1", "-ar", String(rate), "-"]);
        const pcm = new Int16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + (raw.byteLength & ~1)));
        const offset = Math.round(line.at * rate);
        for (let i = 0; i < pcm.length && offset + i < track.length; i += 1) {
          track[offset + i] = Math.max(-32768, Math.min(32767, track[offset + i] + pcm[i]));
        }
      }
    }),
  );
  const header = Buffer.alloc(44);
  const bytes = track.byteLength;
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + bytes, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(bytes, 40);
  await writeFile(file, Buffer.concat([header, Buffer.from(track.buffer)]));
  return true;
}

/** Keeps this render's clips and the most recent others, so undo stays instant and disks stay small. */
async function prune(cache: string, used: string[], keep = 60) {
  const now = new Date();
  await Promise.all(used.map((f) => utimes(f, now, now).catch(() => undefined)));
  const clips = (await readdir(cache)).filter((f) => /^[0-9a-f]{32}\.mp4$/.test(f)).map((f) => path.join(cache, f));
  const aged = await Promise.all(clips.map(async (f) => ({ f, at: (await stat(f)).mtimeMs })));
  const old = aged.sort((a, b) => b.at - a.at).slice(Math.max(keep, used.length));
  await Promise.all(old.map(({ f }) => rm(f, { force: true })));
}

export type RenderResult = { video: string; captions: string; poster: string; seconds: number; scenes: number; reused: number };

export async function render(input: RenderInput, out: string, options: { resolution?: Resolution; cache?: string; onProgress?: Progress; workers?: number } = {}): Promise<RenderResult> {
  const resolution = options.resolution ?? "720p";
  const { spec } = input;
  const cache = options.cache ?? path.join(out, "clips");
  await Promise.all([mkdir(out, { recursive: true }), mkdir(cache, { recursive: true })]);
  const timeline = buildTimeline(spec, Object.fromEntries(Object.entries(input.voice ?? {}).map(([k, v]) => [k, v.seconds])));
  // Whole-video rounding: each cut lands on a frame, and errors never add up.
  const jobs = await Promise.all(
    timeline.scenes.map(async (s, i) => {
      const frames = Math.round((s.start + s.duration) * FPS) - Math.round(s.start * FPS);
      const scene = spec.scenes[i];
      return { scene, frames, file: path.join(cache, `${await clipKey(input, scene, frames, resolution)}.mp4`) };
    }),
  );
  let done = 0;
  const todo = jobs.filter((j) => {
    if (!existsSync(j.file)) return true;
    done += 1;
    options.onProgress?.({ stage: "scene", scene: j.scene.id, done, total: jobs.length, cached: true });
    return false;
  });
  const reused = jobs.length - todo.length;
  const draw = async (list: typeof todo, workers: number) => {
    const again: typeof todo = [];
    const browser = await launch();
    try {
      const queue = [...list].sort((a, b) => b.frames - a.frames);
      await Promise.all(
        Array.from({ length: workers }, async () => {
          for (let job = queue.shift(); job; job = queue.shift()) {
            const tmp = `${job.file}.${process.pid}.tmp.mp4`;
            try {
              await drawClip(browser, input, job.scene, job.frames, resolution, tmp);
              await rename(tmp, job.file);
            } catch (err) {
              await rm(tmp, { force: true });
              if (workers === 1 || err instanceof SceneError) {
                queue.length = 0;
                throw err;
              }
              // The browser gave up, most likely for want of memory. What is left
              // is drawn one page at a time in a fresh one.
              again.push(job, ...queue.splice(0));
              return;
            }
            done += 1;
            options.onProgress?.({ stage: "scene", scene: job.scene.id, done, total: jobs.length });
          }
        }),
      );
    } finally {
      await browser.close();
    }
    return again;
  };
  if (todo.length) {
    const workers = Math.max(1, Math.min(todo.length, options.workers ?? (Number(process.env.STUDIO_RENDER_WORKERS) || pagesAtOnce())));
    const again = await draw(todo, workers);
    if (again.length) await draw(again, 1);
  }

  options.onProgress?.({ stage: "join", done: jobs.length, total: jobs.length });
  const work = path.join(out, `.join-${process.pid}`);
  await mkdir(work, { recursive: true });
  try {
    const list = path.join(work, "clips.txt");
    await writeFile(list, jobs.map((j) => `file '${path.resolve(j.file).replace(/'/g, "'\\''")}'`).join("\n"));
    const audio = path.join(work, "voice.wav");
    const spoken = await mixVoice(input, timeline, audio);
    const joined = path.join(work, "final.mp4");
    await run("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", list, ...(spoken ? ["-i", audio] : []), "-map", "0:v", ...(spoken ? ["-map", "1:a", "-c:a", "aac", "-b:a", "160k"] : []), "-c:v", "copy", "-movflags", "+faststart", joined]);
    const video = path.join(out, "final.mp4");
    const captions = path.join(out, "captions.srt");
    const poster = path.join(out, "poster.jpg");
    await run("ffmpeg", ["-y", "-loglevel", "error", "-ss", String(Math.max(0, timeline.scenes[0].duration - 0.6)), "-i", joined, "-frames:v", "1", "-q:v", "3", path.join(work, "poster.jpg")]);
    await copyFile(path.join(work, "poster.jpg"), poster);
    await writeFile(captions, toSrt(timeline.captions));
    // Last, and in one step: a player never sees half a file.
    await rename(joined, video);
    await prune(cache, jobs.map((j) => j.file));
    return { video, captions, poster, seconds: timeline.duration, scenes: jobs.length, reused };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

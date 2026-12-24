/** Videos as plain folders: video.json next to its pictures, sources, voice and output. */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { applyEdits, keepConfirmations, type EditOp } from "../edit";
import type { StudioBackend, VideoState } from "../mcp/tools";
import type { VideoSpec } from "../spec";
import { validate } from "../validate";
import { matchVoice, type Recording } from "../voices";
import { render, run, stills } from "./render";

const PICTURES = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"]);
const TEXTS = new Set([".txt", ".md", ".markdown", ".html", ".csv", ".tex"]);
const exists = (f: string) => existsSync(f);
const readJson = async <T>(file: string, fallback: T): Promise<T> => (exists(file) ? (JSON.parse(await readFile(file, "utf8")) as T) : fallback);
async function save(file: string, data: string) {
  await writeFile(`${file}.tmp`, data);
  await rename(`${file}.tmp`, file);
}

export class LocalVideos implements StudioBackend {
  constructor(readonly root: string) {}

  dir(id: string) {
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) throw new Error(`"${id}" is not a video id; call list_videos`);
    return path.join(this.root, id);
  }

  private async open(id: string) {
    const dir = this.dir(id);
    const file = path.join(dir, "video.json");
    if (!exists(file)) throw new Error(`There is no video "${id}" in ${this.root}; call list_videos`);
    const list = async (sub: string, kinds: Set<string>) =>
      exists(path.join(dir, sub)) ? (await readdir(path.join(dir, sub))).filter((f) => kinds.has(path.extname(f).toLowerCase())) : [];
    const [raw, pictures, texts, recordings] = await Promise.all([
      readFile(file, "utf8"),
      list("pictures", PICTURES),
      list("sources", TEXTS),
      readJson<Record<string, Recording>>(path.join(dir, "voice", "voice.json"), {}),
    ]);
    const name = (f: string) => path.basename(f, path.extname(f));
    const assets = Object.fromEntries(pictures.map((f) => [name(f), path.join(dir, "pictures", f)]));
    const sources = Object.fromEntries(await Promise.all(texts.map(async (f) => [name(f), await readFile(path.join(dir, "sources", f), "utf8")] as const)));
    const here = Object.fromEntries(Object.entries(recordings).filter(([, r]) => exists(path.join(dir, "voice", r.path))).map(([k, r]) => [k, { ...r, path: path.join(dir, "voice", r.path) }]));
    return { dir, file, raw: JSON.parse(raw) as unknown, assets, sources, recordings: here };
  }

  private async state(id: string): Promise<VideoState> {
    const p = await this.open(id);
    const first = validate(p.raw, { assets: Object.keys(p.assets), sources: p.sources });
    const matched = first.spec ? matchVoice(first.spec, p.recordings) : { voice: {}, needed: 0, missing: [] };
    const seconds = Object.fromEntries(Object.entries(matched.voice).map(([k, v]) => [k, v.seconds]));
    const report = first.spec ? validate(p.raw, { assets: Object.keys(p.assets), sources: p.sources, voice: seconds }) : first;
    const final = path.join(p.dir, "final.mp4");
    const made = await readJson<{ of?: string; seconds?: number }>(path.join(p.dir, "render.json"), {});
    return {
      id,
      report,
      voice: { name: report.spec?.voice ?? "", needed: matched.needed, recorded: matched.needed - matched.missing.length },
      sources: Object.keys(p.sources).map((s) => ({ id: s, title: s })),
      pictures: Object.keys(p.assets),
      render: exists(final) ? { state: made.of === fingerprint(report.spec, seconds) ? "ready" : "stale", where: final, seconds: made.seconds } : { state: "none" },
      open: p.file,
    };
  }

  async list() {
    if (!exists(this.root)) return [];
    const ids = (await readdir(this.root)).filter((d) => exists(path.join(this.root, d, "video.json")));
    const rows = await Promise.all(
      ids.map(async (id) => {
        const file = path.join(this.root, id, "video.json");
        const [info, raw] = await Promise.all([stat(file), readJson<{ title?: string }>(file, {})]);
        return { id, title: raw.title ?? id, updated: info.mtime.toISOString().slice(0, 16).replace("T", " "), render: exists(path.join(this.root, id, "final.mp4")) ? "rendered" : "draft" };
      }),
    );
    return rows.sort((a, b) => b.updated.localeCompare(a.updated));
  }

  async create(raw: unknown): Promise<VideoState> {
    const report = validate(raw);
    if (!report.spec) return { id: "(not saved)", report, voice: { name: "", needed: 0, recorded: 0 }, sources: [], pictures: [], render: { state: "none" } };
    const base = report.spec.title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "video";
    let id = base;
    for (let n = 2; exists(path.join(this.root, id)); n += 1) id = `${base}-${n}`;
    await mkdir(this.dir(id), { recursive: true });
    await this.write(id, keepConfirmations(null, report.spec));
    return this.state(id);
  }

  private write(id: string, spec: VideoSpec) {
    return save(path.join(this.dir(id), "video.json"), `${JSON.stringify(spec, null, 2)}\n`);
  }

  read(id: string) {
    return this.state(id);
  }

  async edit(id: string, ops: EditOp[]) {
    const { spec } = (await this.state(id)).report;
    if (!spec) throw new Error("video.json is not readable as a video; fix it by hand or create it again");
    const next = applyEdits(spec, ops);
    const byPerson = ops.every((o) => o.op === "confirm_claim");
    const kept = byPerson ? next : keepConfirmations(spec, next);
    const after = validate(kept);
    if (!after.spec) throw new Error(after.issues.map((i) => i.message).join("; "));
    await this.write(id, after.spec);
    return this.state(id);
  }

  private async ready(id: string) {
    const [p, { report }] = await Promise.all([this.open(id), this.state(id)]);
    const errors = report.issues.filter((i) => i.level === "error");
    if (!report.spec || errors.length) throw new Error(`Fix these first:\n${errors.map((e) => `- ${[e.scene, e.block].filter(Boolean).join("/")}: ${e.message}`).join("\n")}`);
    return { ...p, spec: report.spec, ...matchVoice(report.spec, p.recordings) };
  }

  async preview(id: string, options: { scenes?: string[]; at?: number[]; perBeat?: boolean }) {
    const p = await this.ready(id);
    const made = await stills({ spec: p.spec, voice: p.voice, assets: p.assets }, { ...options, format: "jpeg", resolution: "480p" });
    return { layout: made.layout, images: made.stills.map(({ image, ...s }) => ({ ...s, data: image.toString("base64"), mimeType: "image/jpeg" })) };
  }

  async source(id: string, source: string) {
    const { sources } = await this.open(id);
    if (!Object.hasOwn(sources, source)) throw new Error(`no source "${source}"; there is ${Object.keys(sources).join(", ") || "none, add one with add_file"}`);
    return sources[source];
  }

  /** Copies a picture or a text into the video's folder. */
  async addFile(id: string, from: string, as?: string): Promise<VideoState> {
    const { dir, raw } = await this.open(id);
    const ext = path.extname(from).toLowerCase();
    const kind = PICTURES.has(ext) ? "pictures" : TEXTS.has(ext) ? "sources" : null;
    if (!kind) throw new Error(`${ext || "that file"} is not supported. Pictures: ${[...PICTURES].join(" ")}. Sources: ${[...TEXTS].join(" ")}. Convert a PDF to text first.`);
    const name = (as ?? path.basename(from, ext)).toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^[^a-z]+/, "").slice(0, 40) || (kind === "pictures" ? "picture" : "source");
    await mkdir(path.join(dir, kind), { recursive: true });
    await copyFile(from, path.join(dir, kind, `${name}${ext}`));
    if (kind === "sources") {
      const spec = validate(raw).spec;
      if (spec && !spec.sources.some((s) => s.id === name)) await this.write(id, { ...spec, sources: [...spec.sources, { id: name, title: path.basename(from) }] });
    }
    return this.state(id);
  }

  async speak(id: string, voice?: string) {
    let { spec, missing, dir } = await this.ready(id);
    const chosen = voice ?? (spec.voice || defaultVoice());
    if (chosen !== spec.voice) {
      await this.write(id, { ...spec, voice: chosen });
      ({ spec, missing, dir } = await this.ready(id));
    }
    const folder = path.join(dir, "voice");
    await mkdir(folder, { recursive: true });
    const index = path.join(folder, "voice.json");
    const known = await readJson<Record<string, Recording>>(index, {});
    const queue = [...new Map(missing.map((m) => [m.text, m])).values()];
    await Promise.all(
      Array.from({ length: 3 }, async () => {
        for (let line = queue.shift(); line; line = queue.shift()) {
          const key = createHash("sha256").update(`${chosen}\n${line.text}`).digest("hex").slice(0, 20);
          await say(line.text, chosen, path.join(folder, `${key}.wav`));
          const seconds = Number((await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path.join(folder, `${key}.wav`)])).toString());
          known[key] = { path: `${key}.wav`, seconds, text: line.text, voice: chosen };
        }
      }),
    );
    await save(index, JSON.stringify(known, null, 1));
    return this.state(id);
  }

  async render(id: string, resolution: "480p" | "720p" | "1080p") {
    const p = await this.ready(id);
    const made = await render({ spec: p.spec, voice: p.voice, assets: p.assets }, p.dir, { resolution, cache: path.join(p.dir, "clips") });
    const seconds = Object.fromEntries(Object.entries(p.voice).map(([k, v]) => [k, v.seconds]));
    await save(path.join(p.dir, "render.json"), JSON.stringify({ of: fingerprint(p.spec, seconds), seconds: made.seconds, resolution, reused: made.reused }));
    return this.state(id);
  }
}

/** What the picture and sound depend on; confirming a fact changes neither. */
function fingerprint(spec: VideoSpec | null, voice: Record<string, number>): string {
  const drawn = spec && { ...spec, scenes: spec.scenes.map((s) => ({ ...s, claims: [] })) };
  return createHash("sha256").update(JSON.stringify([drawn, Object.entries(voice).sort()])).digest("hex").slice(0, 20);
}

const defaultVoice = () => (process.env.STUDIO_TTS_COMMAND ? "default" : process.platform === "darwin" ? "Samantha" : "en");

/**
 * STUDIO_TTS_COMMAND plugs in any speech program: it runs with the words on
 * stdin and STUDIO_VOICE and STUDIO_OUT (a .wav path) in its environment.
 */
async function say(words: string, voice: string, out: string) {
  const custom = process.env.STUDIO_TTS_COMMAND;
  const tmp = `${out}.part${custom || process.platform !== "darwin" ? ".wav" : ".aiff"}`;
  try {
    if (custom) await pipe("/bin/sh", ["-c", custom], words, { STUDIO_VOICE: voice, STUDIO_OUT: tmp });
    else if (process.platform === "darwin") await pipe("say", ["-v", voice, "-o", tmp, "-f", "-"], words);
    else await pipe("espeak-ng", ["-v", voice, "-w", tmp, "--stdin"], words);
    await run("ffmpeg", ["-y", "-loglevel", "error", "-i", tmp, "-ar", "48000", "-ac", "1", out]);
  } finally {
    await rm(tmp, { force: true });
  }
}

async function pipe(cmd: string, args: string[], input: string, env: Record<string, string> = {}) {
  const { spawn } = await import("node:child_process");
  await new Promise<void>((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["pipe", "ignore", "pipe"], env: { ...process.env, ...env } });
    let err = "";
    child.stderr.on("data", (d: Buffer) => (err = (err + d).slice(-600)));
    child.on("error", (e: NodeJS.ErrnoException) => reject(e.code === "ENOENT" ? new Error(`${cmd} is not installed. Set STUDIO_TTS_COMMAND to use another voice program.`) : e));
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`voice failed: ${err.trim() || `exit ${code}`}`))));
    child.stdin.end(input);
  });
}

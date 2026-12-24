/**
 * The video tools, once. The local server (files on disk) and the hosted one
 * (a user's library) both register these and differ only in the backend.
 */
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { catalog } from "../catalog";
import { EditOp } from "../edit";
import { findPassages } from "../quotes";
import type { LayoutIssue } from "../runtime/player";
import { BLOCK_TYPES } from "../spec";
import type { Report } from "../validate";

export type RenderState = {
  state: "none" | "running" | "ready" | "stale" | "failed";
  /** A link or a file path to the finished video. */
  where?: string;
  seconds?: number;
  progress?: string;
  message?: string;
};
export type VideoState = {
  id: string;
  report: Report;
  voice: { name: string; needed: number; recorded: number };
  sources: Array<{ id: string; title: string }>;
  pictures: string[];
  render: RenderState;
  /** Where a person can watch and edit it. */
  open?: string;
  /** This server cannot draw: people see and export the video in their own browser. */
  onDevice?: boolean;
};
export type Preview = { images: Array<{ scene: string; beat?: string; t: number; data: string; mimeType: string }>; layout: LayoutIssue[]; onDevice?: boolean };

export interface StudioBackend {
  list(): Promise<Array<{ id: string; title: string; updated: string; render: string }>>;
  create(spec: unknown): Promise<VideoState>;
  read(id: string): Promise<VideoState>;
  edit(id: string, ops: EditOp[]): Promise<VideoState>;
  preview(id: string, options: { scenes?: string[]; at?: number[]; perBeat?: boolean }): Promise<Preview>;
  source(id: string, source: string): Promise<string>;
  speak(id: string, voice?: string): Promise<VideoState>;
  render(id: string, resolution: "480p" | "720p" | "1080p"): Promise<VideoState>;
}

export const STUDIO_INSTRUCTIONS = `Studio makes explainer videos on any subject and for any level, from "how to boil an egg" to a research result. A video is a JSON document of scenes, narration beats and typed blocks (illustrations, cards, 2D drawings, plots, charts, flows, equations, code, 3D). You write the document; the engine draws, times and checks it, so there is no code to debug and nothing to pay until a voice is recorded.

Order of work
1. studio_guide once, before writing.
2. If the subject is not clear, ask who it is for (everyone, student, expert), how long, and which look. Otherwise choose and say what you chose.
3. create_video with the whole document. Fix every error it returns with edit_video, which takes small changes; do not resend the document.
4. preview_video and look at the pictures. Fix what is cramped, empty or unclear.
5. Tell the user about facts marked "needs a person". Call confirm_facts only for the ones they say are right. Correct or remove the rest.
6. voice_video if they want narration, then render_video. On the hosted server the user records the voice and makes the file in their browser; render_video gives you the link to pass on.
For a change after rendering, edit and render again: scenes you did not touch are reused.`;

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

export function describe(v: VideoState): string {
  const { report } = v;
  const line = (i: Report["issues"][number]) => `- ${[i.scene, i.block].filter(Boolean).join("/") || "video"}: ${i.message}`;
  const errors = report.issues.filter((i) => i.level === "error");
  const advice = report.issues.filter((i) => i.level === "warning" && i.code !== "unconfirmed_claim");
  const open = report.claims.filter((c) => c.status === "unconfirmed");
  const checked = report.claims.filter((c) => c.status === "verified").length;
  const spec = report.spec;
  const out = [`${v.id ? `Video ${v.id}` : "Not saved yet"}${spec ? `: "${spec.title}", ${spec.scenes.length} scenes, ${report.timeline?.estimated ? "about " : ""}${clock(report.timeline?.duration ?? 0)}, ${spec.theme} theme, for ${spec.level === "everyone" ? "everyone" : `${spec.level}s`}` : ""}`];
  if (v.open) out.push(`${v.onDevice ? "Watch, edit and export" : "Watch and edit"}: ${v.open}`);
  if (errors.length) out.push(`Must fix before rendering (${errors.length}):`, ...errors.slice(0, 20).map(line));
  if (advice.length) out.push("Worth improving:", ...advice.slice(0, 12).map(line));
  if (checked) out.push(`${checked} fact${checked > 1 ? "s" : ""} checked automatically.`);
  if (open.length) out.push("Needs a person to say it is true:", ...open.map((c) => `- ${c.scene}/${c.id}: ${c.text}`));
  if (v.voice.needed) out.push(`Voice: ${v.voice.recorded} of ${v.voice.needed} lines recorded${v.voice.name ? ` (${v.voice.name})` : ""}.`);
  const r = v.render;
  if (r.state === "ready") out.push(`Video file: ${r.where}`);
  else if (r.state === "stale") out.push(`Video file (older than your last edit): ${r.where}`);
  else if (r.state === "running") out.push(`Still working${r.progress ? `: ${r.progress}` : ""}. Call get_video in about 15 seconds.`);
  else if (r.state === "failed") out.push(`The last run failed: ${r.message}`);
  return out.join("\n");
}

const text = (t: string) => ({ type: "text" as const, text: t });
const Id = z.string().min(1).max(80).describe("video id");
const ModelOp = EditOp.options.filter((o) => o.shape.op.value !== "confirm_claim");

export type StudioHost = {
  errorText?: (err: unknown) => string;
  /** Extra fields for the host's own player widget. */
  extra?: (v: VideoState) => Record<string, unknown>;
  meta?: (tool: string) => Record<string, unknown> | undefined;
};

export function registerStudio(server: Pick<McpServer, "registerTool">, backend: StudioBackend, host: StudioHost = {}) {
  const wrap = host.errorText ?? ((e: unknown) => (e instanceof Error ? e.message : String(e)));
  type Result = { content: Array<{ type: "text"; text: string } | { type: "image"; data: string; mimeType: string }>; structuredContent?: Record<string, unknown>; isError?: true };
  const tool = <S extends z.ZodObject>(name: string, title: string, description: string, input: S, hints: { read?: boolean; again?: boolean; destroys?: boolean }, run: (args: z.output<S>) => Promise<Result>) => {
    server.registerTool(
      name,
      { title, description, inputSchema: input as z.ZodObject, annotations: { readOnlyHint: Boolean(hints.read), idempotentHint: Boolean(hints.again), destructiveHint: Boolean(hints.destroys), openWorldHint: false }, _meta: host.meta?.(name) },
      async (args) => {
        try {
          return await run(args as z.output<S>);
        } catch (err) {
          return { isError: true as const, content: [text(wrap(err))] };
        }
      },
    );
  };
  const state = (v: VideoState): Result => ({
    content: [text(describe(v))],
    structuredContent: { id: v.id, ok: v.report.ok, render: v.render, voice: v.voice, seconds: v.report.timeline?.duration ?? null, open: v.open ?? null, ...host.extra?.(v) },
    ...(v.report.spec ? {} : { isError: true as const }),
  });

  tool("studio_guide", "How to write a video", "Read this once before writing a video: the document format, every block with an example, teaching advice for each level, and how facts are checked. Pass blocks to re-read only some.", z.object({ blocks: z.array(z.enum(BLOCK_TYPES as [string, ...string[]])).optional() }), { read: true, again: true }, async ({ blocks }) => ({ content: [text(catalog(blocks))] }));

  tool("create_video", "Create video", "Save a new video and check it. `video` is the document described by studio_guide. Returns what to fix. Costs nothing.", z.object({ video: z.looseObject({ title: z.string(), scenes: z.array(z.looseObject({ id: z.string() })).min(1) }) }), {}, async ({ video }) => state(await backend.create(video)));

  tool("list_videos", "List videos", "Saved videos, newest first.", z.object({}), { read: true, again: true }, async () => {
    const videos = await backend.list();
    return { content: [text(videos.length ? videos.map((v) => `${v.id}: "${v.title}" (${v.render}, ${v.updated})`).join("\n") : "No videos yet.")], structuredContent: { videos } };
  });

  tool("get_video", "Get video", "One video: its state, and its document when you ask for scenes. Pass scenes: [\"all\"] for everything, or the ids you are about to edit.", z.object({ id: Id, scenes: z.array(z.string()).optional() }), { read: true, again: true }, async ({ id, scenes }) => {
    const v = await backend.read(id);
    const out = state(v);
    const spec = v.report.spec;
    if (scenes?.length && spec) {
      const all = scenes.includes("all");
      const { scenes: every, ...meta } = spec;
      out.content.push(text(JSON.stringify({ ...(all ? meta : {}), scenes: every.filter((s) => all || scenes.includes(s.id)) })));
    } else if (spec) out.content.push(text(`Scenes: ${spec.scenes.map((s) => `${s.id} "${s.title}" [${s.blocks.map((b) => `${b.id}:${b.type}`).join(", ")}]`).join("; ")}`));
    return out;
  });

  tool(
    "edit_video",
    "Edit video",
    'Change parts of a video. All ops apply, or none. {op:"set_meta",meta:{theme,level,terms,title,colors,…}} {op:"put_scene",scene,before?} {op:"remove_scene",scene} {op:"move_scene",scene,before|null} {op:"set_scene",scene,title?,layout?} {op:"put_block",scene,block} {op:"remove_block",scene,block} {op:"put_beats",scene,beats} {op:"say",scene,beat,say} {op:"put_claim",scene,claim} {op:"remove_claim",scene,claim}. put_ replaces the item with the same id or adds it.',
    z.object({ id: Id, ops: z.array(z.looseObject({ op: z.enum(ModelOp.map((o) => o.shape.op.value) as [string, ...string[]]) })).min(1).max(40) }),
    { destroys: true },
    async ({ id, ops }) =>
      state(
        await backend.edit(
          id,
          ops.map((op, i) => {
            const parsed = EditOp.safeParse(op);
            if (parsed.success) return parsed.data;
            const issue = parsed.error.issues[0];
            throw new Error(`op ${i + 1} (${op.op}): ${issue.path.join(".")} ${issue.message}`);
          }),
        ),
      ),
  );

  tool("preview_video", "Preview video", "Pictures of the video: the end of every scene, every beat of the scenes you name, or exact seconds. Also reports text that does not fit. Look at them and fix problems before rendering. Costs nothing.", z.object({ id: Id, scenes: z.array(z.string()).max(6).optional(), at: z.array(z.number().min(0)).max(8).optional() }), { read: true, again: true }, async ({ id, scenes, at }) => {
    const shown = await backend.preview(id, { scenes, at, perBeat: Boolean(scenes?.length) });
    if (shown.onDevice) return { content: [text("This server draws no pictures. Give the user the link to the video: it plays there at once, and lists anything that does not fit. Check your scenes against the guide instead.")] };
    const kept = shown.images.slice(0, 12);
    const content: Result["content"] = [text(shown.layout.length ? `Does not fit:\n${shown.layout.map((l) => `- ${[l.scene, l.block].filter(Boolean).join("/")}: ${l.message}`).join("\n")}` : "Everything fits.")];
    for (const p of kept) content.push(text(`${p.scene}${p.beat ? `/${p.beat}` : ""} at ${p.t.toFixed(1)}s`), { type: "image", data: p.data, mimeType: p.mimeType });
    if (shown.images.length > kept.length) content.push(text(`${shown.images.length - kept.length} more; ask for them by scene.`));
    return { content };
  });

  tool("find_quote", "Find quote in source", "Exact sentences from an attached source about a topic. Copy one into a source claim's quote. Use this instead of remembering what the source says.", z.object({ id: Id, source: z.string().describe("source id"), about: z.string().min(2).max(300) }), { read: true, again: true }, async ({ id, source, about }) => {
    const found = findPassages(await backend.source(id, source), about);
    return { content: [text(found.length ? found.map((p) => `"${p.quote}"`).join("\n\n") : "Nothing in this source is about that. Do not claim that it says so.")] };
  });

  tool("confirm_facts", "Confirm facts", "Record that the user told you these facts are right. Never call it on your own judgement: ask, wait for the answer, then list only the ones they approved.", z.object({ id: Id, facts: z.array(z.object({ scene: z.string(), claim: z.string() })).min(1).max(30), user_said: z.string().min(2).max(300).describe("the user's own words") }), {}, async ({ id, facts }) => state(await backend.edit(id, facts.map((f) => ({ op: "confirm_claim" as const, scene: f.scene, claim: f.claim, confirmed: true })))));

  tool("voice_video", "Record voice", "Record the narration. Only new or changed lines are recorded. Pictures then follow the real speech.", z.object({ id: Id, voice: z.string().max(64).optional().describe("leave out to keep the current voice") }), {}, async ({ id, voice }) => {
    const v = await backend.speak(id, voice);
    const out = state(v);
    if (v.onDevice) out.content.push(text(`The voice is recorded on the user's page: ask them to open ${v.open ?? "the video"} and press Record voice.`));
    return out;
  });

  tool("render_video", "Render video", "Make the MP4, captions file and poster. Scenes that did not change are reused. Use 480p for a draft.", z.object({ id: Id, resolution: z.enum(["480p", "720p", "1080p"]).default("1080p") }), { again: true }, async ({ id, resolution }) => {
    const v = await backend.render(id, resolution);
    const out = state(v);
    if (v.onDevice) out.content.push(text(`The file is made on the user's own device, at no cost: ask them to open ${v.open ?? "the video"} and press Export. It takes about as long as the video, or less.`));
    return out;
  });
}

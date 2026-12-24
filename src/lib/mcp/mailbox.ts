/**
 * Videos from a chat app, on a site that keeps nothing. The document waits here for
 * a week at most, until the user opens its link and their browser takes it over.
 * The link holds a random id that cannot be guessed; whoever has it can open the video.
 */
import { randomUUID } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/server";
import { getCache } from "@vercel/functions";
import { z } from "zod";
import type { Letter } from "@/lib/letter";
import { MOST, readFile } from "@/lib/read-file";
import type { EditOp } from "@/studio/edit";
import { check, COMMANDS, edit, type CheckRequest } from "@/studio/engine";
import { describe, registerStudio, type Preview, type StudioBackend, type VideoState } from "@/studio/mcp/tools";
import type { Report } from "@/studio/validate";
import { download, errorText, fail } from "./shared";
import { currentMcpUser } from "./user-context";

const WEEK = 7 * 86_400;
/** An item of the cache may have 2 MB. */
const ROOM = 1_900_000;
const MAX_PICTURE = 1_000_000;
const LISTED = 40;
const PICTURE = [
  [/^\x89PNG\r\n\x1a\n/, "image/png"],
  [/^\xff\xd8\xff/, "image/jpeg"],
  [/^GIF8/, "image/gif"],
  [/^RIFF[\s\S]{4}WEBP/, "image/webp"],
] as const;

type Stored = Letter & { owner: string; updated: string };
type Listed = { id: string; title: string; updated: string };

const box = () => getCache({ namespace: "nowigetit-mailbox" });

export async function readLetter(id: string): Promise<Stored | null> {
  return /^vid_[0-9a-f]{32}$/.test(id) ? (((await box().get(id)) as Stored | null | undefined) ?? null) : null;
}

async function post(id: string, letter: Omit<Stored, "updated">) {
  const stored: Stored = { ...letter, updated: new Date().toISOString() };
  if (Buffer.byteLength(JSON.stringify(stored)) > ROOM) throw new Error("This video is too large to pass on. Use fewer or smaller pictures.");
  await box().set(id, stored, { ttl: WEEK });
  // The cache drops what it cannot take without a word.
  if ((await readLetter(id))?.rev !== stored.rev) throw new Error("The video could not be kept just now. Try again in a minute.");
  const mine = `list:${stored.owner}`;
  const list = ((await box().get(mine)) as Listed[] | null) ?? [];
  await box().set(mine, [{ id, title: stored.video.title, updated: stored.updated }, ...list.filter((v) => v.id !== id)].slice(0, LISTED), { ttl: WEEK });
}

export class PostedVideos implements StudioBackend {
  constructor(private readonly origin: string) {}

  private async mine(id: string): Promise<Stored> {
    const letter = await readLetter(id);
    if (!letter || letter.owner !== currentMcpUser().id) throw new Error("There is no such video here any more. Videos wait here for a week; the user's own copy is in their browser. Create it again if you need to go on.");
    return letter;
  }

  private request({ video, pictures, sources }: Letter): CheckRequest {
    return { spec: video, assets: pictures, sources: Object.fromEntries(Object.entries(sources).map(([id, s]) => [id, s.text])) };
  }

  private state(id: string, letter: Letter, report: Report = check(this.request(letter))): VideoState {
    return {
      id,
      report,
      voice: { name: "", needed: 0, recorded: 0 },
      sources: Object.entries(letter.sources).map(([key, s]) => ({ id: key, title: s.title })),
      pictures: Object.keys(letter.pictures),
      render: { state: "none" },
      open: `${this.origin}/studio/${id}`,
      onDevice: true,
    };
  }

  /** Saves the next version and says what it looks like now. */
  async revise(id: string, change: (letter: Stored) => Partial<Letter>): Promise<VideoState> {
    const before = await this.mine(id);
    const next = { ...before, ...change(before), rev: before.rev + 1 };
    await post(id, next);
    return this.state(id, next);
  }

  async list() {
    const list = ((await box().get(`list:${currentMcpUser().id}`)) as Listed[] | null) ?? [];
    return list.map((v) => ({ ...v, render: "open the link to watch" }));
  }
  async create(video: unknown) {
    const report = COMMANDS.validate({ spec: video, byModel: true }) as Report;
    const empty = { rev: 1, pictures: {}, sources: {} };
    if (!report.spec) return { ...this.state("", { ...empty, video: null as never }, report), id: "", open: undefined };
    const id = `vid_${randomUUID().replaceAll("-", "")}`;
    const letter = { ...empty, video: report.spec };
    await post(id, { ...letter, owner: currentMcpUser().id });
    return this.state(id, letter, report);
  }
  async read(id: string) {
    return this.state(id, await this.mine(id));
  }
  async edit(id: string, ops: EditOp[]) {
    // Only confirm_facts sends this op, with the user's own words.
    const byModel = !ops.every((op) => op.op === "confirm_claim");
    return this.revise(id, (letter) => {
      const report = edit({ ...this.request(letter), ops, byModel });
      if (!report.spec) throw new Error(report.issues.slice(0, 3).map((i) => i.message).join("; "));
      return { video: report.spec };
    });
  }
  async preview(id: string): Promise<Preview> {
    await this.mine(id);
    return { images: [], layout: [], onDevice: true };
  }
  async source(id: string, source: string) {
    const { sources } = await this.mine(id);
    if (!Object.hasOwn(sources, source)) throw new Error(`There is no source ${source}. Attached: ${Object.keys(sources).join(", ") || "none"}.`);
    return sources[source].text;
  }
  async speak(id: string, voice?: string) {
    return voice ? this.revise(id, ({ video }) => ({ video: { ...video, voice } })) : this.read(id);
  }
  render(id: string) {
    return this.read(id);
  }
}

export function registerPostedVideos(server: Pick<McpServer, "registerTool">, origin: string) {
  const videos = new PostedVideos(origin);
  registerStudio(server, videos, {
    errorText,
    extra: (v) => ({ title: v.report.spec?.title ?? null }),
  });
  const said = (first: string, v: VideoState) => ({ content: [{ type: "text" as const, text: `${first}\n${describe(v)}` }] });

  server.registerTool(
    "attach_source",
    {
      title: "Attach source",
      description: "Attach a document to a video so facts can quote it: a public link to a PDF, Word, PowerPoint, web page or text file, or the text itself. Then use find_quote and source claims with the id you chose.",
      inputSchema: z.object({ id: z.string(), source: z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/).describe("a short id for the source"), title: z.string().min(1).max(200), url: z.url().optional(), text: z.string().max(MOST).optional() }),
      annotations: { readOnlyHint: false, idempotentHint: true, destructiveHint: false, openWorldHint: true },
    },
    async ({ id, source, title, url, text }) => {
      try {
        let words = text?.trim();
        if (!words) {
          if (!url) throw new Error("Pass a url or the text.");
          const { bytes, name } = await download(url);
          words = (await readFile(/\.\w{2,8}$/.test(name) ? name : `${name || "page"}.html`, bytes)).text;
        }
        const kept = words;
        const v = await videos.revise(id, ({ video, sources }) => ({ sources: { ...sources, [source]: { title, text: kept } }, video: { ...video, sources: [...video.sources.filter((s) => s.id !== source), { id: source, title }] } }));
        return said(`Attached "${title}" as ${source}: ${kept.length.toLocaleString("en")} characters.`, v);
      } catch (err) {
        return fail(err);
      }
    },
  );
  server.registerTool(
    "add_picture",
    {
      title: "Add picture",
      description: "Copy a picture of up to 1 MB from a public link into a video, for an image block. Use pictures the user gave you or may use, and put the credit on the block.",
      inputSchema: z.object({ id: z.string(), name: z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/).describe("a short name for the picture"), url: z.url() }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ id, name, url }) => {
      try {
        const { bytes } = await download(url, MAX_PICTURE);
        const start = Buffer.from(bytes.subarray(0, 16)).toString("latin1");
        const type = PICTURE.find(([magic]) => magic.test(start))?.[1];
        if (!type) throw new Error("Use a PNG, JPEG, WebP or GIF picture.");
        const data = `data:${type};base64,${Buffer.from(bytes).toString("base64")}`;
        return said(`Added. Use asset "${name}" in an image block.`, await videos.revise(id, ({ pictures }) => ({ pictures: { ...pictures, [name]: data } })));
      } catch (err) {
        return fail(err);
      }
    },
  );
}

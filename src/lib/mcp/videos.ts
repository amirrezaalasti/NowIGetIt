/** Studio's video tools over the user's library. The tools themselves live in src/studio/mcp. */
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { EditOp } from "@/studio/edit";
import { describe, registerStudio, type Preview, type StudioBackend, type VideoState } from "@/studio/mcp/tools";
import type { VideoSpec } from "@/studio/spec";
import type { Report } from "@/studio/validate";
import { UI, widgetMeta } from "./config";
import { apiJson, signedMediaUrl } from "./fastapi";
import { download, errorText, fail } from "./shared";

type ApiState = {
  id: string | null;
  spec: VideoSpec | null;
  report: Omit<Report, "spec">;
  work: { kind: string; message: string; done: number; total: number; waiting?: boolean } | null;
  on_device?: boolean;
  error: string | null;
  pictures: Record<string, string>;
  voice: { name: string; needed: number; recorded: number };
  render: { state: "none" | "ready" | "stale"; url: string | null; seconds: number | null };
};

/** Chat apps give up on a tool after a few minutes, and most renders take seconds. */
const PATIENCE_MS = 100_000;

export class HostedVideos implements StudioBackend {
  constructor(private readonly origin: string) {}

  private async call(path: string, body?: unknown, method = body === undefined ? "GET" : "POST"): Promise<ApiState> {
    return apiJson<ApiState>(this.origin, `/api/studio${path}`, body === undefined ? { method } : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  }

  private async state(raw: ApiState): Promise<VideoState> {
    const { work, render, spec } = raw;
    const id = raw.id ?? "";
    const where = render?.url ? await signedMediaUrl(this.origin, render.url) : undefined;
    return {
      id,
      report: { ...raw.report, spec: spec ?? (raw.report as Report).spec ?? null },
      voice: raw.voice ?? { name: "", needed: 0, recorded: 0 },
      sources: spec?.sources ?? [],
      pictures: Object.keys(raw.pictures ?? {}),
      render: work
        ? { state: "running", progress: `${work.message}${work.total > 1 ? ` (${work.done} of ${work.total})` : ""}` }
        : raw.error
          ? { state: "failed", message: raw.error }
          : { state: render?.state ?? "none", where, seconds: render?.seconds ?? undefined },
      open: id ? `${this.origin}/studio/${id}` : undefined,
      onDevice: raw.on_device,
    };
  }

  private path(id: string, rest = "") {
    return `/${encodeURIComponent(id)}${rest}`;
  }

  /** Starts background work and waits for it, within reason. */
  private async settle(id: string, start: ApiState): Promise<VideoState> {
    const until = Date.now() + PATIENCE_MS;
    let now = start;
    if (now.work?.waiting) {
      // This server works only while someone is asking, so ask and stay on the line.
      const work = this.call(this.path(id, "/work"), {}).catch(async (err) => {
        const left = await this.call(this.path(id));
        if (left.work) return left;
        throw err;
      });
      now = await Promise.race([work, new Promise<ApiState>((r) => setTimeout(() => r({ ...start, work: { ...start.work!, waiting: false } }), PATIENCE_MS))]);
    }
    while (now.work && Date.now() < until) {
      await new Promise((r) => setTimeout(r, 1500));
      now = await this.call(this.path(id));
    }
    return this.state(now);
  }

  async list() {
    const { videos } = await apiJson<{ videos: Array<{ id: string; title: string; updated_at: string; status: string }> }>(this.origin, "/api/studio");
    return videos.map((v) => ({ id: v.id, title: v.title, updated: v.updated_at, render: v.status }));
  }
  async create(video: unknown) {
    return this.state(await this.call("/import", { video }));
  }
  async read(id: string) {
    return this.state(await this.call(this.path(id)));
  }
  async edit(id: string, ops: EditOp[]) {
    // Only confirm_facts sends this op, with the user's own words.
    const byModel = !ops.every((op) => op.op === "confirm_claim");
    return this.state(await this.call(this.path(id, "/edit"), { ops, by_model: byModel }));
  }
  async preview(id: string, { scenes = [], at = [] }: { scenes?: string[]; at?: number[] }) {
    const { on_device, ...shown } = await apiJson<Preview & { on_device?: boolean }>(this.origin, `/api/studio${this.path(id, "/preview")}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scenes, at }) });
    return { ...shown, onDevice: on_device };
  }
  async source(id: string, source: string) {
    return (await apiJson<{ text: string }>(this.origin, `/api/studio${this.path(id, `/sources/${encodeURIComponent(source)}/text`)}`)).text;
  }
  async speak(id: string, voice?: string) {
    return this.settle(id, await this.call(this.path(id, "/voice"), { voice }));
  }
  async render(id: string, resolution: "480p" | "720p" | "1080p") {
    const now = await this.call(this.path(id));
    if (now.on_device) return this.state(now);
    return this.settle(id, await this.call(this.path(id, "/render"), { resolution }));
  }
  async attach(id: string, ids: string[]) {
    return this.state(await this.call(this.path(id, "/sources"), { ids }, "PUT"));
  }
  async addPicture(id: string, url: string) {
    const { bytes, name } = await download(url, 10 * 1024 * 1024);
    const form = new FormData();
    form.append("file", new Blob([bytes]), name || "picture");
    const raw = await apiJson<ApiState & { added: string }>(this.origin, `/api/studio${this.path(id, "/pictures")}`, { method: "POST", body: form });
    return { added: raw.added, video: await this.state(raw) };
  }
}

export function registerVideos(server: Pick<McpServer, "registerTool">, origin: string) {
  const videos = new HostedVideos(origin);
  registerStudio(server, videos, {
    errorText,
    // Field names the player widget already reads.
    extra: (v) => ({ title: v.report.spec?.title ?? null, video_url: v.render.where ?? null, library_url: v.open ?? null }),
    meta: (tool) => (tool === "render_video" ? widgetMeta(UI.videoPlayer) : undefined),
  });
  const said = (v: VideoState, first = "") => ({ content: [{ type: "text" as const, text: [first, describe(v)].filter(Boolean).join("\n") }] });

  server.registerTool(
    "attach_sources",
    {
      title: "Attach sources",
      description: "Attach the user's documents to a video so facts can quote them. Ids come from extract_source or list_documents. This replaces the current list. Then use find_quote and source claims.",
      inputSchema: z.object({ id: z.string(), source_ids: z.array(z.string()).max(6) }),
      annotations: { readOnlyHint: false, idempotentHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ id, source_ids }) => {
      try {
        const v = await videos.attach(id, source_ids);
        return said(v, `Sources: ${v.sources.map((s) => `${s.id} "${s.title}"`).join(", ") || "none"}.`);
      } catch (err) {
        return fail(err);
      }
    },
  );
  server.registerTool(
    "add_picture",
    {
      title: "Add picture",
      description: "Copy a picture from a public link into a video, for an image block. Use pictures the user gave you or may use, and put the credit on the block.",
      inputSchema: z.object({ id: z.string(), url: z.url() }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async ({ id, url }) => {
      try {
        const { added, video } = await videos.addPicture(id, url);
        return said(video, `Added. Use asset "${added}" in an image block.`);
      } catch (err) {
        return fail(err);
      }
    },
  );
}

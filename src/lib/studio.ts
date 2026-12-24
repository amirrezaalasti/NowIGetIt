/** Client for the Studio API: /api/studio, one JSON state per video. */
import { apiBasePath, getApiToken } from "@/lib/api";
import type { EditOp } from "@/studio/edit";
import type { VideoSpec } from "@/studio/spec";
import type { ClaimResult } from "@/studio/claims";
import type { Issue } from "@/studio/validate";
import type { Timeline } from "@/studio/timeline";

export type Work = { kind: string; message: string; done?: number; total?: number; /** Nobody has started it yet; the page does, with studio.work(). */ waiting?: boolean };
export type ChatLine = { role: "user" | "assistant"; text: string; at?: string };
export type StudioVideo = {
  id: string;
  title: string;
  prompt: string;
  rev: number;
  work: Work | null;
  /** The server cannot draw, so files are made in this browser. */
  on_device: boolean;
  error: string | null;
  chat: ChatLine[];
  can_undo: boolean;
  usage: { calls?: number; tokens_in?: number; tokens_out?: number; spoken_characters?: number };
  pictures: Record<string, string>;
  spec: VideoSpec | null;
  report: { ok: boolean; issues: Issue[]; claims: ClaimResult[]; timeline: Timeline | null } | null;
  voice: { name: string; needed: number; recorded: number; missing_characters: number; lines: Record<string, { seconds: number; url: string }> };
  render: { state: "none" | "ready" | "stale"; url?: string | null; captions?: string | null; poster?: string | null; seconds?: number | null; resolution?: string | null; reused?: number | null; scenes?: number | null };
};
export type StudioListItem = { id: string; title: string; updated_at: string | null; theme: VideoSpec["theme"] | null; level: string | null; scenes: number; status: "working" | "rendered" | "draft"; poster: string | null };
export type StudioOptions = {
  voices: Array<{ id: string; label: string; gender?: string }>;
  languages: Array<{ id: string; label: string; native_label: string }>;
  can_write: boolean;
  can_speak: boolean;
  /** Whether the server can draw; otherwise files are made in the browser. */
  engine: boolean;
  default_voice: string;
};
export type DraftBrief = {
  prompt: string;
  level: VideoSpec["level"];
  seconds: number;
  theme?: VideoSpec["theme"];
  aspect: VideoSpec["aspect"];
  language: string;
  voice?: string;
  colors?: Record<string, string>;
  source_ids: string[];
};
export type Resolution = "480p" | "720p" | "1080p";

export class StudioError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function send<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await getApiToken();
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (typeof init.body === "string") headers.set("Content-Type", "application/json");
  let res: Response;
  try {
    res = await fetch(`${apiBasePath()}/api/studio${path}`, { ...init, headers, cache: "no-store" });
  } catch {
    throw new StudioError("The server cannot be reached. Check your connection and try again.", 0);
  }
  if (res.ok) return (await res.json()) as T;
  const text = await res.text();
  let message = "";
  try {
    const detail = (JSON.parse(text) as { detail?: unknown }).detail;
    if (typeof detail === "string") message = detail;
    else if (detail && typeof detail === "object" && "message" in detail) message = String(detail.message);
  } catch {
    /* not JSON */
  }
  throw new StudioError(message || `Something went wrong (${res.status}). Try again.`, res.status);
}
const post = <T,>(path: string, body: unknown = {}) => send<T>(path, { method: "POST", body: JSON.stringify(body) });
const at = (id: string, rest = "") => `/${encodeURIComponent(id)}${rest}`;

export const studio = {
  list: () => send<{ videos: StudioListItem[] }>("").then((r) => r.videos),
  options: () => send<StudioOptions>("/options"),
  draft: (brief: DraftBrief) => post<StudioVideo>("", brief),
  open: (video: unknown) => post<StudioVideo>("/import", { video }),
  get: (id: string) => send<StudioVideo>(at(id)),
  retry: (id: string) => post<StudioVideo>(at(id, "/retry")),
  edit: (id: string, ops: EditOp[], rev?: number) => post<StudioVideo>(at(id, "/edit"), { ops, rev }),
  undo: (id: string) => post<StudioVideo>(at(id, "/undo")),
  change: (id: string, instruction: string, scene?: string) => post<StudioVideo>(at(id, "/change"), { instruction, scene }),
  voice: (id: string, voice?: string) => post<StudioVideo>(at(id, "/voice"), { voice }),
  render: (id: string, resolution: Resolution, withVoice: boolean) => post<StudioVideo>(at(id, "/render"), { resolution, with_voice: withVoice }),
  work: (id: string) => post<StudioVideo>(at(id, "/work")),
  stop: (id: string) => post<{ ok: boolean }>(at(id, "/stop")),
  sources: (id: string, ids: string[]) => send<StudioVideo>(at(id, "/sources"), { method: "PUT", body: JSON.stringify({ ids }) }),
  addPicture: async (id: string, file: File) => {
    const form = new FormData();
    form.append("file", await smaller(file));
    return send<StudioVideo & { added: string }>(at(id, "/pictures"), { method: "POST", body: form });
  },
};

/** Phone photos are far larger than a video shows, and servers refuse big uploads. */
async function smaller(file: File): Promise<File> {
  if (file.size < 3_000_000 || !/^image\/(png|jpeg|webp)$/.test(file.type)) return file;
  const photo = await createImageBitmap(file);
  const scale = Math.min(1, 2400 / Math.max(photo.width, photo.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(photo.width * scale);
  canvas.height = Math.round(photo.height * scale);
  canvas.getContext("2d")!.drawImage(photo, 0, 0, canvas.width, canvas.height);
  photo.close();
  // WebP keeps transparent parts; a browser that cannot write it answers with PNG.
  const type = file.type === "image/jpeg" ? "image/jpeg" : "image/webp";
  const made = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.88));
  return made && made.size < file.size ? new File([made], file.name, { type: made.type }) : file;
}

/** Everything the picture and sound depend on. Confirming a fact changes none of it. */
export const pictureOf = ({ spec, voice, pictures }: Pick<StudioVideo, "spec" | "voice" | "pictures">) =>
  JSON.stringify({ spec: spec && { ...spec, scenes: spec.scenes.map((s) => ({ ...s, claims: [] })) }, lines: voice.lines, pictures });

/** Files are served to whoever holds a token, so links carry one. */
export async function signed(path: string | null | undefined): Promise<string> {
  if (!path) return "";
  return withToken(path, await getApiToken());
}
/** The website serves files from its disk; files of a hosted project come through the API. */
export const withToken = (path: string, token: string) => `${path.startsWith("/api/studio/") ? apiBasePath() : ""}${path}${path.includes("?") ? "&" : "?"}access_token=${encodeURIComponent(token)}`;

export const clock = (seconds: number) => {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

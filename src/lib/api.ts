import { isLoopbackHostname, resolveBrowserApiBase } from "./api-origin";
import { ON_DEVICE } from "./where";

export type PipelineEvent = {
  type: string;
  message: string;
  data?: Record<string, unknown> | null;
};

export type JobSummary = {
  job_id: string;
  title?: string | null;
  prompt?: string | null;
  created_at?: string | null;
  has_result?: boolean;
  has_final_video?: boolean;
  status?: string | null;
  kind?: "video" | "document" | "podcast" | "quiz" | "interactive" | string;
};

export type HumanComment = {
  id: string;
  job_id: string;
  scene_id: string;
  comment: string;
  timestamp?: number | null;
  global_timestamp?: number | null;
  frame_url?: string | null;
  scene_title?: string | null;
  author: string;
  created_at: string;
};

export type VideoTimelineEntry = {
  scene_id: string;
  title: string;
  start: number;
  duration: number;
  end: number;
};

export type VideoMarksPayload = {
  marks: HumanComment[];
  timeline: VideoTimelineEntry[];
};

export type JobRuntimeStatus = {
  job_id: string;
  status: "complete" | "running" | "awaiting_plan" | "awaiting_render" | "interrupted" | "error" | "unknown" | string;
  /** The main generation pipeline is building scenes. */
  running: boolean;
  /** True when the pipeline OR any single-scene edit is in flight. */
  any_task_running?: boolean;
  /** Task keys currently running: "pipeline" and/or "scene:<id>". */
  active_tasks?: string[];
  /** Scenes that cannot be edited right now because a writer holds them. */
  busy_scenes?: string[];
  event_count: number;
  has_result: boolean;
  has_final_video: boolean;
  error?: string | null;
};

export type JobDetail = {
  job_id: string;
  meta?: Record<string, unknown> | null;
  scene_plan?: Record<string, unknown> | null;
  final_debug?: Record<string, unknown> | null;
  result?: Record<string, unknown> | null;
  final_video_url?: string | null;
  gif_url?: string | null;
  scenes: Array<{
    scene_id: string;
    section?: Record<string, unknown>;
    code_final?: string;
    video_url?: string;
    vlm_reviews?: Array<Record<string, unknown>>;
    human_comments?: HumanComment[];
    files?: string[];
  }>;
  events?: Array<Record<string, unknown>>;
  urls?: Record<string, string>;
  runtime?: JobRuntimeStatus;
  timeline?: VideoTimelineEntry[];
  video_marks?: HumanComment[];
};

const ACTIVE_JOB_KEY = "nowigetit:activeJobId";

export function getStoredActiveJobId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return sessionStorage.getItem(ACTIVE_JOB_KEY);
  } catch {
    return null;
  }
}

export function setStoredActiveJobId(jobId: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (jobId) sessionStorage.setItem(ACTIVE_JOB_KEY, jobId);
    else sessionStorage.removeItem(ACTIVE_JOB_KEY);
  } catch {
    /* ignore quota / private mode */
  }
}

type TokenCache = { token: string; expiresAt: number };

let tokenCache: TokenCache | null = null;

function apiBase(): string {
  return resolveBrowserApiBase(process.env.NEXT_PUBLIC_API_BASE_URL);
}

/** Public alias for API origin (non-media calls). */
export function apiBasePath(): string {
  return apiBase();
}

/**
 * Same-origin URL for job media files.
 * Served by Next.js from disk so playback is not blocked by Manim on :8000.
 */
export function mediaUrl(
  path: string | null | undefined,
  cacheBust?: number | string,
): string {
  if (!path) return "";
  let pathname = path;
  if (path.startsWith("http://") || path.startsWith("https://")) {
    try {
      const u = new URL(path);
      pathname = u.pathname;
    } catch {
      return "";
    }
  }
  if (!pathname.startsWith("/")) pathname = `/${pathname}`;

  const params = new URLSearchParams();
  if (tokenCache?.token) {
    params.set("access_token", tokenCache.token);
  }
  if (cacheBust !== undefined) {
    params.set("cb", String(cacheBust));
  }
  const q = params.toString();
  return q ? `${pathname}?${q}` : pathname;
}

export function clearApiToken() {
  tokenCache = null;
}

export async function getApiToken(): Promise<string> {
  if (tokenCache && tokenCache.expiresAt > Date.now() + 60_000) {
    return tokenCache.token;
  }
  const res = await fetch("/api/auth/api-token", { cache: "no-store" });
  if (!res.ok) {
    tokenCache = null;
    throw new Error("Sign in required");
  }
  const data = (await res.json()) as { accessToken: string; expiresAt: number };
  tokenCache = { token: data.accessToken, expiresAt: data.expiresAt };
  return data.accessToken;
}

async function authHeaders(
  extra?: Record<string, string>,
): Promise<Record<string, string>> {
  const token = await getApiToken();
  return {
    Authorization: `Bearer ${token}`,
    ...extra,
  };
}

export function assetUrl(path: string | null | undefined): string {
  if (!path) return "";
  // Job files: always same-origin (Next disk serve) — never hit busy :8000.
  const pathname =
    path.startsWith("http://") || path.startsWith("https://")
      ? (() => {
          try {
            return new URL(path).pathname;
          } catch {
            return path;
          }
        })()
      : path;
  if (pathname.includes("/api/jobs/") && pathname.includes("/file/")) {
    return mediaUrl(pathname);
  }
  const base = path.startsWith("http") ? path : `${apiBase()}${path}`;
  if (!tokenCache?.token) return base;
  const sep = base.includes("?") ? "&" : "?";
  return `${base}${sep}access_token=${encodeURIComponent(tokenCache.token)}`;
}

/** Prefetch a token so media URLs can include access_token. */
export async function ensureApiToken(): Promise<string | null> {
  try {
    return await getApiToken();
  } catch {
    return null;
  }
}

/** A scene can't be edited because the pipeline or another edit holds it. */
export class SceneBusyError extends Error {
  readonly sceneId: string | null;
  constructor(message: string, sceneId: string | null) {
    super(message);
    this.name = "SceneBusyError";
    this.sceneId = sceneId;
  }
}

/**
 * Read a FastAPI error body as a sentence. `detail` is a plain string for most
 * errors and an object for coded ones (quota, SCENE_BUSY) — returning the raw
 * text would surface JSON to the user.
 */
async function readError(res: Response, fallback: string): Promise<Error> {
  const text = await res.text();
  let message = text;
  let code: string | null = null;
  let sceneId: string | null = null;
  try {
    const parsed = JSON.parse(text) as { detail?: unknown };
    const detail = parsed?.detail;
    if (typeof detail === "string") {
      message = detail;
    } else if (detail && typeof detail === "object") {
      const obj = detail as Record<string, unknown>;
      if (typeof obj.message === "string") message = obj.message;
      if (typeof obj.code === "string") code = obj.code;
      if (typeof obj.scene_id === "string") sceneId = obj.scene_id;
    }
  } catch {
    /* not JSON — keep the raw text */
  }
  if (code === "SCENE_BUSY" || res.status === 409) {
    return new SceneBusyError(message || fallback, sceneId);
  }
  return new Error(message || fallback);
}

export async function addSceneComment(
  jobId: string,
  sceneId: string,
  comment: string,
  timestamp?: number,
  extras?: {
    globalTimestamp?: number;
    frameBase64?: string;
  },
): Promise<HumanComment> {
  const res = await fetch(
    `${apiBase()}/api/jobs/${jobId}/scenes/${sceneId}/comments`,
    {
      method: "POST",
      headers: await authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        comment,
        timestamp,
        global_timestamp: extras?.globalTimestamp,
        frame_base64: extras?.frameBase64,
      }),
    },
  );
  if (!res.ok) throw new Error("Failed to post comment");
  return res.json();
}

export async function fetchVideoMarks(jobId: string): Promise<VideoMarksPayload> {
  const res = await fetch(`${apiBase()}/api/jobs/${jobId}/marks`, {
    headers: await authHeaders(),
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Failed to load video marks");
  return res.json();
}

export async function addVideoMark(
  jobId: string,
  comment: string,
  extras: {
    globalTimestamp?: number;
    timestamp?: number;
    sceneId?: string;
    frameBase64?: string;
  },
): Promise<HumanComment> {
  const res = await fetch(`${apiBase()}/api/jobs/${jobId}/marks`, {
    method: "POST",
    headers: await authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({
      comment,
      global_timestamp: extras.globalTimestamp,
      timestamp: extras.timestamp,
      scene_id: extras.sceneId,
      frame_base64: extras.frameBase64,
    }),
  });
  if (!res.ok) {
    throw await readError(res, "Failed to save video mark");
  }
  return res.json();
}

export async function streamRetouch(
  jobId: string,
  sceneId: string,
  comment: string,
  timestamp: number | undefined,
  onEvent: (event: PipelineEvent) => void,
  signal?: AbortSignal,
  commentId?: string,
): Promise<void> {
  const res = await fetch(
    `${apiBase()}/api/jobs/${jobId}/scenes/${sceneId}/retouch/stream`,
    {
      method: "POST",
      headers: await authHeaders({
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      }),
      body: JSON.stringify({ comment, timestamp, comment_id: commentId }),
      signal,
      cache: "no-store",
    },
  );
  if (!res.ok) {
    throw await readError(res, `Retouch failed (${res.status})`);
  }
  if (!res.body) throw new Error("No response stream");

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split("\n\n");
    buffer = parts.pop() ?? "";
    for (const part of parts) {
      const line = part.startsWith("data: ") ? part.slice(6) : part;
      if (!line.trim()) continue;
      try {
        onEvent(JSON.parse(line) as PipelineEvent);
      } catch {
        /* non-JSON line */
      }
    }
  }
}

export async function approveScene(
  jobId: string,
  sceneId: string,
): Promise<{
  ok: boolean;
  final_video_url: string | null;
  scene_video_url: string | null;
  note?: string;
}> {
  const res = await fetch(
    `${apiBase()}/api/jobs/${jobId}/scenes/${sceneId}/approve`,
    {
      method: "POST",
      headers: await authHeaders({ "Content-Type": "application/json" }),
    },
  );
  if (!res.ok) {
    throw await readError(res, `Approve failed (${res.status})`);
  }
  return res.json();
}

export type TtsVoiceOption = {
  id: string;
  gender: string;
  label: string;
};

export type LanguageOption = {
  id: string;
  label: string;
  native_label: string;
};

export type LengthPreset = "clip" | "short" | "standard" | "deep";
/** Many short scenes vs fewer longer ones (total video length unchanged). */
export type ScenePacing = "short" | "balanced" | "long";
export type Audience = "hs" | "undergrad" | "general";
export type VisualEngine = "auto" | "manim" | "movie";

export async function fetchHealth(): Promise<{
  ok: boolean;
  model?: string;
  manim_model?: string;
  vlm_model?: string;
  openrouter_configured?: boolean;
  tts_configured?: boolean;
  tts_model?: string;
  tts_voice?: string;
  tts_voices?: TtsVoiceOption[];
  languages?: LanguageOption[];
  manim_render_enabled?: boolean;
  manim_available?: boolean;
  manim_version?: string;
  auth_configured?: boolean;
  supabase_configured?: boolean;
  storage_mode?: "local" | "mongo" | "supabase";
  supabase_available?: boolean;
  database?: string;
  mongodb_configured?: boolean;
  render_worker_configured?: boolean;
  render_worker_ok?: boolean | null;
  render_worker_detail?: string | null;
}> {
  try {
    const res = await fetch(`${apiBase()}/api/health`, { cache: "no-store" });
    if (!res.ok) throw new Error("API health check failed");
    return res.json();
  } catch (err) {
    throw friendlyFetchError(err, "Health check");
  }
}

export type UsageSnapshot = {
  user_id: string;
  period_start: string;
  llm: {
    tokens_used: number;
    tokens_limit: number;
    requests_used: number;
    requests_limit: number;
  };
  storage: {
    bytes_used: number;
    bytes_limit: number;
  };
  unlimited?: boolean;
};

export async function fetchMe(signal?: AbortSignal): Promise<{
  user: {
    id: string;
    email?: string | null;
    name?: string | null;
    image?: string | null;
  };
  usage: UsageSnapshot | null;
  openrouter_key?: {
    configured: boolean;
    masked_key: string | null;
    fingerprint: string | null;
  };
  supabase_configured: boolean;
  storage_mode: "local" | "mongo" | "supabase";
  supabase_available: boolean;
  artifacts_root?: string;
}> {
  try {
    const res = await fetch(`${apiBase()}/api/me`, {
      cache: "no-store",
      headers: await authHeaders(),
      signal,
    });
    if (!res.ok) throw new Error("Failed to load account usage");
    return res.json();
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw friendlyFetchError(err, "Account usage");
  }
}

export type OpenRouterKeyStatus = {
  configured: boolean;
  masked_key: string | null;
  fingerprint: string | null;
};

export async function saveOpenRouterKey(apiKey: string): Promise<OpenRouterKeyStatus> {
  const res = await fetch(`${apiBase()}/api/me/openrouter-key`, {
    method: "PUT",
    cache: "no-store",
    headers: {
      ...(await authHeaders()),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ api_key: apiKey }),
  });
  if (!res.ok) {
    let message = "Failed to save OpenRouter API key";
    try {
      const body = (await res.json()) as { detail?: unknown };
      if (typeof body.detail === "string") message = body.detail;
    } catch {
      /* keep default */
    }
    throw new Error(message);
  }
  return res.json();
}

export async function clearOpenRouterKey(): Promise<OpenRouterKeyStatus> {
  const res = await fetch(`${apiBase()}/api/me/openrouter-key`, {
    method: "DELETE",
    cache: "no-store",
    headers: await authHeaders(),
  });
  if (!res.ok) {
    throw new Error("Failed to remove OpenRouter API key");
  }
  return res.json();
}

export async function setStorageMode(
  mode: "local" | "mongo" | "supabase",
): Promise<{
  storage_mode: "local" | "mongo" | "supabase";
  supabase_configured: boolean;
  supabase_available: boolean;
}> {
  const res = await fetch(`${apiBase()}/api/me/storage`, {
    method: "PUT",
    cache: "no-store",
    headers: {
      ...(await authHeaders()),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ mode }),
  });
  if (!res.ok) {
    let message = "Failed to update storage mode";
    try {
      const body = (await res.json()) as { detail?: unknown };
      if (typeof body.detail === "string") message = body.detail;
    } catch {
      /* keep default */
    }
    throw new Error(message);
  }
  return res.json();
}

export async function listJobs(): Promise<JobSummary[]> {
  const res = await fetch(`${apiBase()}/api/jobs`, {
    cache: "no-store",
    headers: await authHeaders(),
  });
  if (!res.ok) throw new Error("Failed to list jobs");
  const data = await res.json();
  return data.jobs || [];
}

export async function fetchJob(jobId: string): Promise<JobDetail> {
  const res = await fetch(`${apiBase()}/api/jobs/${jobId}`, {
    cache: "no-store",
    headers: await authHeaders(),
  });
  if (!res.ok) throw new Error(`Job not found: ${jobId}`);
  return res.json();
}

export async function fetchJobStatus(jobId: string): Promise<JobRuntimeStatus> {
  const res = await fetch(`${apiBase()}/api/jobs/${jobId}/status`, {
    cache: "no-store",
    headers: await authHeaders(),
  });
  if (!res.ok) throw new Error(`Job status unavailable: ${jobId}`);
  return res.json();
}

export async function streamJobEvents(
  jobId: string,
  onEvent: (event: PipelineEvent) => void,
  opts?: { after?: number; signal?: AbortSignal },
): Promise<void> {
  const after = opts?.after ?? 0;
  try {
    const res = await fetch(
      `${apiBase()}/api/jobs/${jobId}/events/stream?after=${after}`,
      {
        method: "GET",
        headers: await authHeaders({ Accept: "text/event-stream" }),
        signal: opts?.signal,
        cache: "no-store",
      },
    );
    if (!res.ok) {
      const detail = await res.text();
      throw new Error(detail || `Event stream failed (${res.status})`);
    }
    await readSseStream(res, onEvent);
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw friendlyFetchError(err, "Job events");
  }
}

export type SceneSectionDraft = {
  id: string;
  title: string;
  narration: string;
  visual_description: string;
  animation_beats: string[];
  duration_seconds: number;
  camera_notes?: string;
  visual_device?: string;
  visual_engine?: "manim" | "movie" | "";
  style_tags?: string[];
};

export type ScenePlanDraft = {
  title: string;
  concept_summary: string;
  style_notes?: string;
  visual_identity?: string;
  palette?: Record<string, string>;
  scenes: SceneSectionDraft[];
};

export type GenerateOptions = {
  prompt: string;
  source_doc_ids?: string[];
  resolution?: "480p" | "720p" | "1080p";
  skip_render?: boolean;
  length_preset?: LengthPreset;
  scene_pacing?: ScenePacing;
  audience?: Audience;
  visual_engine?: VisualEngine;
  language?: string;
  tts_voice?: string;
  /** Generate spoken narration (default true). */
  include_audio?: boolean;
  /** Burn narration as on-screen subtitles (default true). */
  include_subtitles?: boolean;
  plan_only?: boolean;
};

function friendlyFetchError(err: unknown, action: string): Error {
  const msg = err instanceof Error ? err.message : String(err);
  if (
    msg === "Failed to fetch" ||
    msg.includes("NetworkError") ||
    msg.includes("Load failed")
  ) {
    const hosted =
      typeof window !== "undefined" && !isLoopbackHostname(window.location.hostname);
    if (hosted) {
      return new Error(
        `${action}: cannot reach the API on this site. Refresh, or check that /api is up.`,
      );
    }
    const base = apiBase() || "(same-origin / Next rewrite)";
    return new Error(
      `${action}: cannot reach API at ${base}. Start it with npm run dev:api (or npm run dev:all).`,
    );
  }
  return err instanceof Error ? err : new Error(msg);
}

async function readSseStream(
  res: Response,
  onEvent: (event: PipelineEvent) => void,
): Promise<void> {
  if (!res.body) throw new Error("No response stream");
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split("\n\n");
    buffer = parts.pop() || "";
    for (const part of parts) {
      const dataLine = part
        .split("\n")
        .map((l) => l.trim())
        .find((l) => l.startsWith("data:"));
      if (!dataLine) continue;
      const raw = dataLine.replace(/^data:\s*/, "");
      if (!raw) continue;
      onEvent(JSON.parse(raw) as PipelineEvent);
    }
  }

  const trailing = buffer
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l.startsWith("data:"));
  if (trailing) {
    onEvent(JSON.parse(trailing.replace(/^data:\s*/, "")) as PipelineEvent);
  }
}

export async function streamGenerate(
  options: GenerateOptions | string,
  onEvent: (event: PipelineEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const opts: GenerateOptions =
    typeof options === "string" ? { prompt: options } : options;
  try {
    const res = await fetch(`${apiBase()}/api/generate/stream`, {
      method: "POST",
      headers: await authHeaders({
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      }),
      body: JSON.stringify({
        prompt: opts.prompt,
        source_doc_ids: opts.source_doc_ids ?? [],
        skip_render: opts.skip_render ?? false,
        resolution: opts.resolution ?? "720p",
        length_preset: opts.length_preset ?? "standard",
        scene_pacing: opts.scene_pacing ?? "balanced",
        audience: opts.audience ?? "general",
        visual_engine: opts.visual_engine ?? "auto",
        language: opts.language ?? "en",
        plan_only: opts.plan_only ?? true,
        ...(opts.plan_only ?? true
          ? {}
          : {
              tts_voice: opts.tts_voice ?? "Kore",
              include_audio: opts.include_audio ?? true,
              include_subtitles: opts.include_subtitles ?? true,
            }),
      }),
      signal,
      cache: "no-store",
    });

    if (!res.ok) {
      const detail = await res.text();
      throw new Error(detail || `Generate failed (${res.status})`);
    }
    await readSseStream(res, onEvent);
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw friendlyFetchError(err, "Generate");
  }
}

export async function cancelJob(jobId: string): Promise<void> {
  const res = await fetch(`${apiBase()}/api/jobs/${jobId}/cancel`, {
    method: "POST",
    headers: await authHeaders({ "Content-Type": "application/json" }),
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(detail || "Failed to cancel job");
  }
}

export async function updateJobPlan(
  jobId: string,
  plan: ScenePlanDraft,
): Promise<void> {
  const res = await fetch(`${apiBase()}/api/jobs/${jobId}/plan`, {
    method: "PUT",
    headers: await authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ plan }),
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(detail || "Failed to save plan");
  }
}

export async function revisePlanWithAI(
  jobId: string,
  instructions: string,
  signal?: AbortSignal,
): Promise<ScenePlanDraft> {
  try {
    const res = await fetch(`${apiBase()}/api/jobs/${jobId}/plan/revise`, {
      method: "POST",
      headers: await authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ instructions }),
      signal,
      cache: "no-store",
    });
    if (!res.ok) {
      const detail = await res.text();
      throw new Error(detail || `Revise plan failed (${res.status})`);
    }
    const data = (await res.json()) as { plan: Record<string, unknown> };
    return planDraftFromRecord(data.plan);
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw friendlyFetchError(err, "Revise storyboard");
  }
}

function planDraftFromRecord(data: Record<string, unknown>): ScenePlanDraft {
  const scenes = (data.scenes as Array<Record<string, unknown>>) || [];
  return {
    title: String(data.title || "Untitled"),
    concept_summary: String(data.concept_summary || ""),
    style_notes: String(data.style_notes || ""),
    visual_identity: String(data.visual_identity || ""),
    palette: (data.palette as Record<string, string>) || {},
    scenes: scenes.map((s, i) => ({
      id: String(s.id || s.scene_id || `scene_${i + 1}`),
      title: String(s.title || `Scene ${i + 1}`),
      narration: String(s.narration || ""),
      visual_description: String(s.visual_description || ""),
      animation_beats: Array.isArray(s.animation_beats)
        ? (s.animation_beats as string[])
        : [],
      duration_seconds: Number(s.duration_seconds) || 8,
      camera_notes: String(s.camera_notes || ""),
      visual_device: String(s.visual_device || ""),
      visual_engine:
        s.visual_engine === "movie" || s.visual_engine === "manim"
          ? s.visual_engine
          : "",
      style_tags: Array.isArray(s.style_tags) ? (s.style_tags as string[]) : [],
    })),
  };
}

export async function streamContinue(
  jobId: string,
  onEvent: (event: PipelineEvent) => void,
  signal?: AbortSignal,
  opts?: {
    resolution?: string;
    skip_render?: boolean;
    language?: string;
    tts_voice?: string;
    include_audio?: boolean;
    include_subtitles?: boolean;
  },
): Promise<void> {
  try {
    const res = await fetch(`${apiBase()}/api/jobs/${jobId}/continue/stream`, {
      method: "POST",
      headers: await authHeaders({
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      }),
      body: JSON.stringify({
        resolution: opts?.resolution ?? "720p",
        skip_render: opts?.skip_render ?? false,
        language: opts?.language,
        tts_voice: opts?.tts_voice,
        include_audio: opts?.include_audio,
        include_subtitles: opts?.include_subtitles,
      }),
      signal,
      cache: "no-store",
    });
    if (!res.ok) {
      const detail = await res.text();
      throw new Error(detail || `Continue failed (${res.status})`);
    }
    await readSseStream(res, onEvent);
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw friendlyFetchError(err, "Continue");
  }
}

export async function streamRegenerateScene(
  jobId: string,
  sceneId: string,
  onEvent: (event: PipelineEvent) => void,
  opts?: {
    direction?: string;
    section?: SceneSectionDraft;
    signal?: AbortSignal;
  },
): Promise<void> {
  const res = await fetch(
    `${apiBase()}/api/jobs/${jobId}/scenes/${sceneId}/regenerate/stream`,
    {
      method: "POST",
      headers: await authHeaders({
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      }),
      body: JSON.stringify({
        direction: opts?.direction ?? "",
        section: opts?.section,
        skip_render: false,
      }),
      signal: opts?.signal,
      cache: "no-store",
    },
  );
  if (!res.ok) {
    throw await readError(res, `Regenerate failed (${res.status})`);
  }
  await readSseStream(res, onEvent);
}

export type DocumentAskAction =
  | "explain"
  | "explain_figure"
  | "comment"
  | "simplify"
  | "translate"
  | "quiz"
  | "deepen"
  | "relate"
  | "critique"
  | "summarize_slide"
  | "summarize_document"
  | "outline_document"
  | "extract_formula"
  | "key_takeaways"
  | "misconceptions"
  | "turn_into_video_prompt"
  | "freeform";

export type DocumentAskScope = "slide" | "document";

export type DocumentBlock = {
  id: string;
  slide_id: string;
  type: string;
  text: string;
  html_snippet?: string;
  image_path?: string | null;
  image_url?: string | null;
};

export type DocumentSlide = {
  id: string;
  index: number;
  title: string;
  html?: string;
  html_url?: string | null;
  plain_text?: string;
  block_ids: string[];
};

export type DocumentManifest = {
  doc_id: string;
  title: string;
  source_filename: string;
  source_ext: string;
  status: string;
  slide_count: number;
  slides: DocumentSlide[];
  blocks: Record<string, DocumentBlock>;
  markdown_url?: string | null;
  created_at?: string;
};

export type DocumentListItem = {
  doc_id: string;
  title?: string | null;
  source_filename?: string | null;
  created_at?: string | null;
  status?: string | null;
  slide_count?: number;
  kind?: string;
};

export type DocumentAnnotation = {
  id: string;
  doc_id: string;
  slide_id: string;
  block_id?: string | null;
  action: string;
  message: string;
  reply: string;
  author: string;
  created_at: string;
  pinned?: boolean;
};

export type DocumentDetail = {
  doc_id: string;
  manifest: DocumentManifest;
  annotations: DocumentAnnotation[];
  urls?: Record<string, string>;
};

export type DocumentAskTurn = {
  role: "user" | "assistant";
  content: string;
};

export type DocumentAskResult = {
  doc_id: string;
  slide_id: string;
  block_id?: string | null;
  action: DocumentAskAction;
  reply: string;
  comment_id?: string | null;
  video_prompt?: string | null;
  user_message?: string;
};

export async function listDocuments(limit = 50): Promise<DocumentListItem[]> {
  const res = await fetch(`${apiBase()}/api/documents?limit=${limit}`, {
    headers: await authHeaders(),
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Failed to list documents");
  const data = (await res.json()) as { documents: DocumentListItem[] };
  return data.documents || [];
}

export async function getDocument(docId: string): Promise<DocumentDetail> {
  const res = await fetch(`${apiBase()}/api/documents/${docId}`, {
    headers: await authHeaders(),
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Failed to load document");
  return res.json();
}

export async function deleteDocument(docId: string): Promise<void> {
  const res = await fetch(`${apiBase()}/api/documents/${docId}`, {
    method: "DELETE",
    headers: await authHeaders(),
    cache: "no-store",
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(detail || `Delete failed (${res.status})`);
  }
}

export async function uploadDocument(file: File): Promise<{
  doc_id: string;
  title: string;
  slide_count: number;
  status: string;
  manifest: DocumentManifest;
}> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`${apiBase()}/api/documents/upload`, {
    method: "POST",
    headers: await authHeaders(),
    body: form,
    cache: "no-store",
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(detail || `Upload failed (${res.status})`);
  }
  return res.json();
}

/** Progressive upload: emits status / slide_ready / complete as pages convert. */
export async function uploadDocumentStream(
  file: File,
  onEvent: (event: PipelineEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`${apiBase()}/api/documents/upload/stream`, {
    method: "POST",
    headers: await authHeaders({ Accept: "text/event-stream" }),
    body: form,
    signal,
    cache: "no-store",
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(detail || `Upload failed (${res.status})`);
  }
  await readSseStream(res, onEvent);
}

export async function askDocument(
  docId: string,
  body: {
    action: DocumentAskAction;
    slide_id: string;
    block_id?: string | null;
    message?: string;
    language?: string;
    scope?: DocumentAskScope;
    save_as_comment?: boolean;
    prior_reply?: string | null;
    conversation?: DocumentAskTurn[];
  },
): Promise<DocumentAskResult> {
  const res = await fetch(`${apiBase()}/api/documents/${docId}/ask`, {
    method: "POST",
    headers: await authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(body),
    cache: "no-store",
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(detail || `Ask failed (${res.status})`);
  }
  return res.json();
}

export async function saveDocumentComment(
  docId: string,
  body: {
    slide_id: string;
    block_id?: string | null;
    action?: string;
    message?: string;
    reply: string;
    author?: string;
  },
): Promise<DocumentAnnotation> {
  const res = await fetch(`${apiBase()}/api/documents/${docId}/comments`, {
    method: "POST",
    headers: await authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(body),
    cache: "no-store",
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(detail || `Save comment failed (${res.status})`);
  }
  return res.json();
}

export async function deleteDocumentComment(
  docId: string,
  commentId: string,
): Promise<void> {
  const res = await fetch(
    `${apiBase()}/api/documents/${docId}/comments/${commentId}`,
    {
      method: "DELETE",
      headers: await authHeaders(),
      cache: "no-store",
    },
  );
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(detail || `Delete comment failed (${res.status})`);
  }
}

// ── Interactive Scene Editor ──────────────────────────────────────────────

export type SceneElementPoint = { x: number; y: number };

export type SceneElement = {
  id: string;
  type: string;
  variable_name: string;
  line_number: number;
  x: number;
  y: number;
  width: number;
  height: number;
  radius?: number;
  fill_color: string | null;
  fill_opacity: number;
  stroke_color: string | null;
  stroke_width: number;
  rotation: number;
  scale: number;
  text?: string | null;
  font_size?: number | null;
  points?: SceneElementPoint[];
  start_point?: SceneElementPoint;
  end_point?: SceneElementPoint;
};

export type SceneElementEdit = Partial<SceneElement> & {
  variable_name: string;
  line_number: number;
};

export async function fetchSceneElements(
  jobId: string,
  sceneId: string,
): Promise<{ elements: SceneElement[]; scene_id: string; job_id: string }> {
  const res = await fetch(
    `${apiBase()}/api/jobs/${jobId}/scenes/${sceneId}/elements`,
    {
      headers: await authHeaders(),
      cache: "no-store",
    },
  );
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(detail || `Fetch elements failed (${res.status})`);
  }
  return res.json();
}

export async function saveSceneElements(
  jobId: string,
  sceneId: string,
  edits: SceneElementEdit[],
): Promise<{ ok: boolean; edit_count: number }> {
  const res = await fetch(
    `${apiBase()}/api/jobs/${jobId}/scenes/${sceneId}/elements`,
    {
      method: "PUT",
      headers: await authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ edits }),
      cache: "no-store",
    },
  );
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(detail || `Save elements failed (${res.status})`);
  }
  return res.json();
}

export async function applySceneEdits(
  jobId: string,
  sceneId: string,
  edits: SceneElementEdit[],
): Promise<{
  ok: boolean;
  scene_id: string;
  video_url: string | null;
  elements: SceneElement[];
  render_log: string | null;
}> {
  const res = await fetch(
    `${apiBase()}/api/jobs/${jobId}/scenes/${sceneId}/apply-edits`,
    {
      method: "POST",
      headers: await authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ edits }),
      cache: "no-store",
    },
  );
  if (!res.ok) {
    throw await readError(res, `Apply edits failed (${res.status})`);
  }
  return res.json();
}

export type LearnKind = "podcast" | "quiz" | "interactive";

export type LearnGenerateOptions = {
  kind: LearnKind;
  prompt: string;
  source_doc_ids?: string[];
  audience?: Audience;
  language?: string;
  length_preset?: LengthPreset;
  tts_voice?: string;
  partner_voice?: string;
  style?: "dialogue" | "solo";
  question_count?: number;
  difficulty?: "easy" | "medium" | "hard" | "mixed";
};

export type PodcastLine = { speaker: "host" | "guide"; text: string };
export type PodcastChapter = {
  id: string;
  title: string;
  covers_step?: string;
  summary?: string;
  lines: PodcastLine[];
  duration_seconds: number;
  start_seconds: number;
};
export type PodcastScript = {
  title: string;
  tagline?: string;
  style: "dialogue" | "solo";
  host_name?: string;
  guide_name?: string;
  chapters: PodcastChapter[];
  takeaways: string[];
};
export type QuizChoice = { id: string; text: string };
export type QuizQuestion = {
  id: string;
  type: "multiple_choice" | "true_false" | "numeric" | "short_answer";
  prompt: string;
  choices: QuizChoice[];
  correct: string;
  numeric_tolerance?: number;
  explanation: string;
  hint: string;
  covers_step?: string;
  difficulty?: string;
  why_it_matters?: string;
};
export type QuizPaper = {
  title: string;
  intro: string;
  questions: QuizQuestion[];
  pass_score: number;
};
export type LabParameter = {
  id: string;
  label: string;
  min: number;
  max: number;
  step: number;
  default: number;
  unit: string;
  description: string;
};
export type LabReadout = {
  id: string;
  label: string;
  expr: string;
  unit: string;
  precision: number;
};
export type LabVisual = {
  kind:
    | "function_plot"
    | "projectile"
    | "wave"
    | "compound_growth"
    | "unit_circle"
    | "spring"
    | "vector_2d"
    | "slope_line"
    | "geometry";
  title?: string;
  x_label?: string;
  y_label?: string;
  x_min: number;
  x_max: number;
  y_min?: number | null;
  y_max?: number | null;
  expr?: string;
  animate?: boolean;
  points?: Array<{ id: string; x: string; y: string; label?: string }>;
  segments?: string[][];
  fills?: string[][];
  target_x?: number | null;
  target_y?: number | null;
  target_radius?: number;
};
export type LabGoal = {
  type: "observe" | "change_param" | "quiz" | "target" | "acknowledge";
  param?: string;
  min_delta?: number;
  readout?: string;
  value?: number;
  tolerance?: number;
  quiz?: {
    prompt: string;
    choices: QuizChoice[];
    correct: string;
    explanation: string;
  } | null;
};
export type LabPhase = {
  id: string;
  kind:
    | "orient"
    | "explore"
    | "predict"
    | "test"
    | "challenge"
    | "check"
    | "reflect";
  title: string;
  coach: string;
  locked_params: string[];
  suggested_params?: Record<string, number>;
  goal: LabGoal;
  hint: string;
  success: string;
};
export type InteractiveLesson = {
  title: string;
  tagline?: string;
  core_question?: string;
  payoff?: string;
  running_example?: string;
  visual: LabVisual;
  parameters: LabParameter[];
  readouts: LabReadout[];
  phases: LabPhase[];
  misconceptions?: string[];
};

export type LearnItemDetail = {
  id: string;
  kind: LearnKind | string;
  title: string;
  status: string;
  payload: Record<string, unknown>;
  progress?: Record<string, unknown>;
  urls?: Record<string, string>;
};

export type ExtractedSource = {
  id: string;
  title: string;
  filename: string;
  char_count: number;
  preview?: string;
  kind: "source" | "document";
};

export type SourceLibraryItem = {
  id: string;
  title: string;
  filename: string;
  kind: "source" | "document";
  created_at?: string | null;
  status?: string;
};

export async function extractSourceFile(file: File): Promise<ExtractedSource> {
  if (ON_DEVICE) {
    const { addSource } = await import("@/lib/studio-device");
    const s = await addSource(file.name, new Uint8Array(await file.arrayBuffer()));
    return { id: s.id, title: s.title, filename: s.filename, char_count: s.text.length, preview: s.text.slice(0, 400), kind: "source" };
  }
  const form = new FormData();
  form.append("file", file);
  try {
    const res = await fetch(`${apiBase()}/api/source/extract`, {
      method: "POST",
      headers: await authHeaders(),
      body: form,
      cache: "no-store",
    });
    if (!res.ok) {
      throw await readError(res, `Could not read ${file.name}`);
    }
    return res.json();
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw friendlyFetchError(err, "Read file");
  }
}

export async function listSourceLibrary(limit = 30): Promise<SourceLibraryItem[]> {
  if (ON_DEVICE) {
    const { sources } = await import("@/lib/studio-device");
    return (await sources()).slice(0, limit).map((s) => ({ id: s.id, title: s.title, filename: s.filename, kind: "source", created_at: new Date(s.at).toISOString(), status: "ready" }));
  }
  const res = await fetch(`${apiBase()}/api/source/library?limit=${limit}`, {
    headers: await authHeaders(),
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Failed to list attached files");
  const data = (await res.json()) as { items: SourceLibraryItem[] };
  return data.items || [];
}

export async function streamLearnGenerate(
  options: LearnGenerateOptions,
  onEvent: (event: PipelineEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  if (ON_DEVICE) return (await import("./learn-device")).makeLearnItem(options, onEvent, signal);
  return requestLearn(options, onEvent, signal);
}

export async function requestLearn(
  options: LearnGenerateOptions & { attached?: Array<{ title: string; text: string }>; record?: boolean },
  onEvent: (event: PipelineEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  try {
    const res = await fetch(`${apiBase()}/api/learn/generate/stream`, {
      method: "POST",
      headers: await authHeaders({
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      }),
      body: JSON.stringify(options),
      signal,
      cache: "no-store",
    });
    if (!res.ok) {
      const detail = await res.text();
      throw new Error(detail || `Learn generate failed (${res.status})`);
    }
    await readSseStream(res, onEvent);
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw friendlyFetchError(err, "Learn generate");
  }
}

export async function fetchLearnItem(itemId: string): Promise<LearnItemDetail> {
  if (ON_DEVICE) return (await import("./learn-device")).learnItem(itemId);
  const res = await fetch(`${apiBase()}/api/learn/${encodeURIComponent(itemId)}`, {
    cache: "no-store",
    headers: await authHeaders(),
  });
  if (!res.ok) throw await readError(res, `Learn item not found: ${itemId}`);
  return res.json();
}

export async function gradeQuiz(
  itemId: string,
  answers: Array<{ question_id: string; answer: string | number | boolean | null }>,
): Promise<{
  id: string;
  score: number;
  correct_count: number;
  total: number;
  passed: boolean;
  questions: Array<{
    question_id: string;
    correct: boolean;
    expected: string;
    explanation: string;
    hint: string;
  }>;
}> {
  const res = await fetch(
    `${apiBase()}/api/learn/${encodeURIComponent(itemId)}/grade`,
    {
      method: "POST",
      headers: await authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ answers }),
      cache: "no-store",
    },
  );
  if (!res.ok) throw await readError(res, "Grade failed");
  return res.json();
}

export async function submitLabProgress(
  itemId: string,
  body: {
    phase_id: string;
    params: Record<string, number>;
    answers: Record<string, string>;
    completed_phases: string[];
  },
): Promise<{
  id: string;
  phase_id: string;
  goal_met: boolean;
  message: string;
  readouts: Record<string, number>;
  completed_phases: string[];
}> {
  const res = await fetch(
    `${apiBase()}/api/learn/${encodeURIComponent(itemId)}/progress`,
    {
      method: "POST",
      headers: await authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(body),
      cache: "no-store",
    },
  );
  if (!res.ok) throw await readError(res, "Progress failed");
  return res.json();
}

export type ProviderCatalogItem = {
  id: string;
  label: string;
  kind: "llm" | "tts" | "both" | string;
  base_url: string;
  default_llm: string;
  default_manim: string;
  default_vlm: string;
  default_tts: string;
  docs_url: string;
  placeholder: string;
  notes: string;
};

export type SavedProviderKey = {
  provider: string;
  configured: boolean;
  hint: string;
  base_url?: string;
  updated_at?: string | null;
};

export type ProviderPrefs = {
  llm_provider: string;
  tts_provider: string;
  llm_model: string;
  manim_model: string;
  vlm_model: string;
  tts_model: string;
};

export type KeysState = {
  providers: ProviderCatalogItem[];
  keys: SavedProviderKey[];
  prefs: ProviderPrefs;
  platform: { llm: boolean; tts: boolean };
  active: {
    llm_provider: string;
    tts_provider: string;
    llm_model: string;
    manim_model: string;
    vlm_model: string;
    tts_model: string;
    using_own_llm_key: boolean;
    using_own_tts_key: boolean;
    llm_ready: boolean;
    tts_ready: boolean;
  };
};

export async function fetchKeys(): Promise<KeysState> {
  const res = await fetch(`${apiBase()}/api/me/keys`, {
    headers: await authHeaders(),
    cache: "no-store",
  });
  if (!res.ok) throw await readError(res, "Failed to load provider keys");
  return res.json();
}

export async function saveProviderKey(
  provider: string,
  apiKey: string,
  baseUrl?: string,
): Promise<SavedProviderKey> {
  const res = await fetch(`${apiBase()}/api/me/keys`, {
    method: "PUT",
    headers: await authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({
      provider,
      api_key: apiKey,
      base_url: baseUrl || undefined,
    }),
    cache: "no-store",
  });
  if (!res.ok) throw await readError(res, "Failed to save API key");
  return res.json();
}

export async function deleteProviderKey(provider: string): Promise<KeysState> {
  const res = await fetch(
    `${apiBase()}/api/me/keys/${encodeURIComponent(provider)}`,
    {
      method: "DELETE",
      headers: await authHeaders(),
      cache: "no-store",
    },
  );
  if (!res.ok) throw await readError(res, "Failed to delete API key");
  return res.json();
}

export async function saveProviderPrefs(
  prefs: Partial<ProviderPrefs>,
): Promise<KeysState> {
  const res = await fetch(`${apiBase()}/api/me/keys/prefs`, {
    method: "PUT",
    headers: await authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(prefs),
    cache: "no-store",
  });
  if (!res.ok) throw await readError(res, "Failed to save provider preferences");
  return res.json();
}

export async function validateProviderKey(
  provider: string,
  apiKey?: string,
  baseUrl?: string,
): Promise<{ ok: boolean; provider: string }> {
  const res = await fetch(`${apiBase()}/api/me/keys/validate`, {
    method: "POST",
    headers: await authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({
      provider,
      api_key: apiKey || undefined,
      base_url: baseUrl || undefined,
    }),
    cache: "no-store",
  });
  if (!res.ok) throw await readError(res, "Key check failed");
  return res.json();
}

export type YoutubeStatus = {
  configured: boolean;
  connected: boolean;
  channel_title?: string | null;
  channel_id?: string | null;
  updated_at?: string | null;
  redirect_path?: string;
  return_to?: string;
};

export async function fetchYoutubeStatus(): Promise<YoutubeStatus> {
  const res = await fetch(`${apiBase()}/api/me/youtube`, {
    headers: await authHeaders(),
    cache: "no-store",
  });
  if (!res.ok) throw await readError(res, "Failed to load YouTube status");
  return res.json();
}

export async function youtubeConnectUrl(
  origin: string,
  returnTo = "/pipeline",
): Promise<{ url: string; redirect_uri: string; configured: boolean }> {
  const params = new URLSearchParams({ origin, return_to: returnTo });
  const res = await fetch(
    `${apiBase()}/api/me/youtube/connect?${params.toString()}`,
    {
      headers: await authHeaders(),
      cache: "no-store",
    },
  );
  if (!res.ok) throw await readError(res, "Failed to start YouTube connect");
  return res.json();
}

export async function disconnectYoutube(): Promise<YoutubeStatus> {
  const res = await fetch(`${apiBase()}/api/me/youtube`, {
    method: "DELETE",
    headers: await authHeaders(),
    cache: "no-store",
  });
  if (!res.ok) throw await readError(res, "Failed to disconnect YouTube");
  return res.json();
}

export type YoutubePublishResult = {
  video_id: string;
  url: string;
  title: string;
  privacy: string;
  channel_title?: string | null;
};

export async function publishJobToYoutube(
  jobId: string,
  opts?: {
    title?: string;
    description?: string;
    privacy?: "public" | "unlisted" | "private";
    tags?: string[];
  },
): Promise<YoutubePublishResult> {
  const res = await fetch(`${apiBase()}/api/jobs/${jobId}/publish/youtube`, {
    method: "POST",
    headers: await authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({
      title: opts?.title,
      description: opts?.description,
      privacy: opts?.privacy ?? "unlisted",
      tags: opts?.tags,
    }),
    cache: "no-store",
  });
  if (!res.ok) throw await readError(res, "YouTube publish failed");
  return res.json();
}

export type PaperPipelineOptions = {
  prompt?: string;
  source_doc_ids: string[];
  resolution?: "480p" | "720p" | "1080p";
  length_preset?: LengthPreset;
  scene_pacing?: ScenePacing;
  audience?: Audience;
  language?: string;
  tts_voice?: string;
  include_audio?: boolean;
  include_subtitles?: boolean;
  auto_publish?: boolean;
  youtube_privacy?: "public" | "unlisted" | "private";
  youtube_title?: string;
  youtube_description?: string;
};

export async function streamPaperPipeline(
  options: PaperPipelineOptions,
  onEvent: (event: PipelineEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  try {
    const res = await fetch(`${apiBase()}/api/pipelines/paper/stream`, {
      method: "POST",
      headers: await authHeaders({
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      }),
      body: JSON.stringify({
        prompt: options.prompt ?? "",
        source_doc_ids: options.source_doc_ids,
        resolution: options.resolution ?? "720p",
        length_preset: options.length_preset ?? "standard",
        scene_pacing: options.scene_pacing ?? "balanced",
        audience: options.audience ?? "general",
        language: options.language ?? "en",
        tts_voice: options.tts_voice ?? "Kore",
        include_audio: options.include_audio ?? true,
        include_subtitles: options.include_subtitles ?? true,
        plan_only: false,
        kind: "paper_pipeline",
        auto_publish: options.auto_publish ?? false,
        youtube_privacy: options.youtube_privacy ?? "unlisted",
        youtube_title: options.youtube_title,
        youtube_description: options.youtube_description,
      }),
      signal,
      cache: "no-store",
    });
    if (!res.ok) {
      const detail = await res.text();
      throw new Error(detail || `Paper pipeline failed (${res.status})`);
    }
    await readSseStream(res, onEvent);
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw friendlyFetchError(err, "Paper pipeline");
  }
}

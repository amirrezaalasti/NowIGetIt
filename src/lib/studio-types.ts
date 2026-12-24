/** What the Studio pages know about a video, wherever it is kept. */
import type { EditOp } from "@/studio/edit";
import type { VideoSpec } from "@/studio/spec";
import type { ClaimResult } from "@/studio/claims";
import type { Issue } from "@/studio/validate";
import type { Timeline } from "@/studio/timeline";

export type Work = { kind: string; message: string; done?: number; total?: number };
export type ChatLine = { role: "user" | "assistant"; text: string; at?: string };
export type StudioVideo = {
  id: string;
  title: string;
  prompt: string;
  rev: number;
  work: Work | null;
  /** Files are made in this browser, not on a server. */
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
  default_voice: string;
  /** Nobody is signed in: editing and export work, writing and voices do not. */
  signed_out?: boolean;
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

/** The same calls, whether projects are kept in this browser or on a server. */
export type StudioClient = {
  list(): Promise<StudioListItem[]>;
  options(): Promise<StudioOptions>;
  draft(brief: DraftBrief): Promise<{ id: string }>;
  /** Starts from a finished document. */
  open(video: unknown): Promise<{ id: string }>;
  get(id: string): Promise<StudioVideo>;
  retry(id: string): Promise<StudioVideo>;
  edit(id: string, ops: EditOp[], rev?: number): Promise<StudioVideo>;
  undo(id: string): Promise<StudioVideo>;
  change(id: string, instruction: string, scene?: string): Promise<StudioVideo>;
  voice(id: string, voice?: string): Promise<StudioVideo>;
  render(id: string, resolution: Resolution, withVoice: boolean): Promise<StudioVideo>;
  stop(id: string): Promise<unknown>;
  addPicture(id: string, file: File): Promise<StudioVideo & { added: string }>;
};

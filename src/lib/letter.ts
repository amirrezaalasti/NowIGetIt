/** What a chat app leaves for the browser: a document and what belongs to it. */
import type { VideoSpec } from "@/studio/spec";

export type Letter = {
  rev: number;
  video: VideoSpec;
  /** Pictures as data URLs. */
  pictures: Record<string, string>;
  sources: Record<string, { title: string; text: string }>;
};

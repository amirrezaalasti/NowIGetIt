/** Studio for the pages. On the public site projects stay in the visitor's browser. */
import { getApiToken } from "@/lib/api";
import { onDevice } from "@/lib/studio-device";
import { onServer } from "@/lib/studio-server";
import type { StudioClient, StudioVideo } from "@/lib/studio-types";
import { ON_DEVICE } from "@/lib/where";

export * from "@/lib/studio-types";

export const studio: StudioClient = ON_DEVICE ? onDevice : onServer;

/** Everything the picture and sound depend on. Confirming a fact changes none of it. */
export const pictureOf = ({ spec, voice, pictures }: Pick<StudioVideo, "spec" | "voice" | "pictures">) =>
  JSON.stringify({ spec: spec && { ...spec, scenes: spec.scenes.map((s) => ({ ...s, claims: [] })) }, lines: voice.lines, pictures });

/** Turns a file path of a video into a link. Server files are served to whoever holds a token. */
export async function linker(): Promise<(path: string) => string> {
  if (ON_DEVICE) return (path) => path;
  const token = await getApiToken();
  return (path) => `${path}${path.includes("?") ? "&" : "?"}access_token=${encodeURIComponent(token)}`;
}
export const signed = async (path: string | null | undefined) => (path ? (await linker())(path) : "");

export const clock = (seconds: number) => {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

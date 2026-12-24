/** Matches recordings to lines. A recording counts only if it says today's words in today's voice. */
import type { VideoSpec } from "./spec";
import { beatKey } from "./timeline";

export type Recording = { path: string; seconds: number; text: string; voice: string };

export function matchVoice(spec: VideoSpec, recordings: Record<string, Recording>) {
  const voice: Record<string, { path: string; seconds: number }> = {};
  const missing: Array<{ key: string; text: string }> = [];
  let needed = 0;
  for (const scene of spec.scenes) {
    for (const beat of scene.beats) {
      const text = beat.say.trim();
      if (!text) continue;
      needed += 1;
      const key = beatKey(scene.id, beat.id);
      const have = Object.values(recordings).find((r) => r.text === text && r.voice === spec.voice);
      if (have) voice[key] = { path: have.path, seconds: have.seconds };
      else missing.push({ key, text });
    }
  }
  return { voice, missing, needed };
}

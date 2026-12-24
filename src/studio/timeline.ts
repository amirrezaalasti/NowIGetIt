/** Turns beats into seconds. Narration drives the clock; pictures follow it. */
import type { Block, Scene, VideoSpec } from "./spec";

/** Measured speech length per beat, keyed "sceneId/beatId". */
export type VoiceTimings = Record<string, number>;

export type BeatTime = { id: string; start: number; end: number; speech: number; estimated: boolean };
export type SceneTime = { id: string; start: number; duration: number; beats: BeatTime[] };
export type Caption = { start: number; end: number; text: string };
export type Timeline = { duration: number; scenes: SceneTime[]; captions: Caption[]; estimated: boolean };

const LEAD_IN = 0.45;
const BEAT_GAP = 0.28;
const TAIL = 0.75;
const SILENT_BEAT = 1.6;
/** Reading pace when nobody is speaking is slower than speech. */
const WORDS_PER_SECOND = 2.55;
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g;

export const beatKey = (sceneId: string, beatId: string) => `${sceneId}/${beatId}`;

export function estimateSpeech(text: string): number {
  const clean = text.trim();
  if (!clean) return 0;
  const dense = clean.match(CJK)?.length ?? 0;
  const words = clean.replace(CJK, " ").split(/\s+/).filter(Boolean).length;
  const pauses = clean.match(/[.!?;:,。！？、]/g)?.length ?? 0;
  return Math.max(0.8, words / WORDS_PER_SECOND + dense / 4.6 + pauses * 0.12);
}

export function sceneTimeline(scene: Scene, voice: VoiceTimings = {}): Omit<SceneTime, "start"> {
  let t = LEAD_IN;
  const beats = scene.beats.map((beat): BeatTime => {
    const measured = voice[beatKey(scene.id, beat.id)];
    const speech = measured ?? estimateSpeech(beat.say);
    const start = t;
    t += (speech || SILENT_BEAT) + (beat.hold ?? 0) + BEAT_GAP;
    return { id: beat.id, start, end: t, speech, estimated: measured === undefined && Boolean(beat.say.trim()) };
  });
  return { id: scene.id, duration: round(t - BEAT_GAP + TAIL), beats };
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/** Split a line into captions of at most two short rows, timed by length. */
export function captionChunks(text: string, start: number, seconds: number): Caption[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean || seconds <= 0) return [];
  const dense = (clean.match(CJK)?.length ?? 0) > clean.length / 3;
  const limit = dense ? 28 : 74;
  const chunks: string[] = [];
  for (const sentence of clean.split(/(?<=[.!?。！？])\s*/).filter(Boolean)) {
    const units = dense ? [...sentence] : sentence.split(" ");
    const joiner = dense ? "" : " ";
    const count = Math.max(1, Math.ceil(sentence.length / limit));
    const target = sentence.length / count;
    let line = "";
    let made = 0;
    for (const unit of units) {
      const next = line ? line + joiner + unit : unit;
      // Break near equal lengths so the last caption is not one stray word, and
      // at a comma when one is close.
      const comma = /[,;:，、]$/.test(line) && line.length > target * 0.55;
      if (line && made < count - 1 && (comma || next.length > target + unit.length / 2)) {
        chunks.push(line);
        made += 1;
        line = unit;
      } else {
        line = next;
      }
    }
    if (line) chunks.push(line);
  }
  const total = chunks.reduce((n, c) => n + c.length + 6, 0);
  let t = start;
  return chunks.map((chunk) => {
    const len = (seconds * (chunk.length + 6)) / total;
    const cap = { start: round(t), end: round(t + len), text: chunk };
    t += len;
    return cap;
  });
}

export function buildTimeline(spec: VideoSpec, voice: VoiceTimings = {}): Timeline {
  let cursor = 0;
  let estimated = false;
  const captions: Caption[] = [];
  const scenes = spec.scenes.map((scene): SceneTime => {
    const local = sceneTimeline(scene, voice);
    const start = round(cursor);
    cursor += local.duration;
    local.beats.forEach((b, i) => {
      estimated ||= b.estimated;
      captions.push(...captionChunks(scene.beats[i].say, start + b.start, b.speech + 0.15));
    });
    return { ...local, start };
  });
  return { duration: round(cursor), scenes, captions, estimated };
}

export function sceneAt(timeline: Timeline, t: number): number {
  for (let i = timeline.scenes.length - 1; i >= 0; i -= 1) {
    if (t >= timeline.scenes[i].start) return i;
  }
  return 0;
}

/** A block whose parts all wait for a beat arrives with the first of them. */
export function arrivesOn(block: Pick<Block, "at">, beats: ReadonlyArray<{ id: string }>): string | undefined {
  if (block.at) return block.at;
  const parts = Object.entries(block).flatMap(([k, v]) => (["items", "lines", "nodes", "objects"].includes(k) && Array.isArray(v) ? (v as Array<{ at?: string }>) : []));
  if (!parts.length || parts.some((p) => !p.at)) return undefined;
  return beats.find((b) => parts.some((p) => p.at === b.id))?.id;
}

/** Seconds (within the scene) when a block is on screen. */
export function blockWindow(block: Pick<Block, "at" | "until">, time: Pick<SceneTime, "beats" | "duration">): [number, number] {
  const find = (id?: string) => time.beats.find((b) => b.id === id);
  // The first beat's visuals arrive during the lead-in, not after it.
  const at = arrivesOn(block, time.beats);
  const start = !at || at === time.beats[0]?.id ? 0.1 : (find(at)?.start ?? 0.1);
  const end = block.until ? (find(block.until)?.start ?? time.duration) : time.duration;
  return [start, Math.max(start, end)];
}

export function srtTime(t: number, comma = ","): string {
  const ms = Math.max(0, Math.round(t * 1000));
  const two = (n: number) => String(n).padStart(2, "0");
  return `${two(Math.floor(ms / 3_600_000))}:${two(Math.floor(ms / 60_000) % 60)}:${two(Math.floor(ms / 1000) % 60)}${comma}${String(ms % 1000).padStart(3, "0")}`;
}

export function toSrt(captions: Caption[]): string {
  return captions.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text}\n`).join("\n");
}

/**
 * Makes the MP4 on the viewer's own device: every frame is drawn by the page,
 * encoded by the browser and kept in memory until it is saved. Nothing is sent
 * anywhere. Loaded only when somebody exports.
 */
import { registerAacEncoder } from "@mediabunny/aac-encoder";
import { AudioBufferSource, BufferTarget, CanvasSource, canEncodeAudio, getFirstEncodableVideoCodec, Mp4OutputFormat, Output, Quality } from "mediabunny";
import { beatKey, toSrt } from "../timeline";
import type { Player } from "./player";
import { liftOffZero } from "./silence";
import { Camera } from "./snapshot";

export const FPS = 30;
const RATE = 48_000;
export type ExportRequest = { height: 480 | 720 | 1080; audio: Record<string, string> };
export type Exported = { video: Blob; poster: Blob; captions: string; seconds: number; frames: number; drawn: number; codec: string };

/** Every line at its exact time on one track, so sound cannot drift from the picture. */
async function mix(player: Player, audio: Record<string, string>): Promise<AudioBuffer | null> {
  const lines = player.timeline.scenes.flatMap((scene) => scene.beats.flatMap((beat) => (audio[beatKey(scene.id, beat.id)] ? [{ at: scene.start + beat.start, url: audio[beatKey(scene.id, beat.id)] }] : [])));
  if (!lines.length) return null;
  const desk = new OfflineAudioContext(1, Math.ceil(player.timeline.duration * RATE), RATE);
  await Promise.all(
    lines.map(async ({ at, url }) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error("A voice recording could not be loaded. Check your connection and try again.");
      const node = desk.createBufferSource();
      node.buffer = await desk.decodeAudioData(await res.arrayBuffer());
      node.connect(desk.destination);
      node.start(at);
    }),
  );
  return desk.startRendering();
}

/** By now everything is encoded but the last bit. An encoder that is stuck must not leave people waiting. */
const inTime = (work: Promise<unknown>) => {
  let late: ReturnType<typeof setTimeout>;
  const limit = new Promise((_, no) => (late = setTimeout(() => no(new Error("The file could not be finished. Try again, or use another browser.")), 90_000)));
  return Promise.race([work, limit]).finally(() => clearTimeout(late));
};

export async function makeFile(player: Player, { height, audio }: ExportRequest, onProgress: (done: number, total: number) => void): Promise<Exported> {
  if (typeof VideoEncoder === "undefined") throw new Error("This browser cannot make video files. Use a current Chrome, Edge, Safari or Firefox.");
  const { timeline } = player;
  const camera = new Camera(player, height / Math.min(...player.size));
  const { canvas } = camera;
  const format = new Mp4OutputFormat({ fastStart: "in-memory" });
  const quality = new Quality("high");
  const codec = await getFirstEncodableVideoCodec(["avc", "hevc", "vp9", "av1"], { width: canvas.width, height: canvas.height, quality });
  if (!codec) throw new Error("This browser cannot encode video at this size. Try a smaller one, or another browser.");
  const target = new BufferTarget();
  const output = new Output({ format, target });
  const picture = new CanvasSource(canvas, { codec, quality, keyFrameInterval: 2 });
  output.addVideoTrack(picture, { frameRate: FPS });
  const sound = await mix(player, audio);
  let voice: AudioBufferSource | null = null;
  if (sound) {
    if (!(await canEncodeAudio("aac", { numberOfChannels: 1, sampleRate: RATE }))) {
      registerAacEncoder();
      liftOffZero(sound.getChannelData(0));
    }
    voice = new AudioBufferSource({ codec: "aac", quality });
    output.addAudioTrack(voice);
  }
  try {
    await output.start();
    const spoken = voice && sound ? voice.add(sound).then(() => voice!.close()) : null;
    const frames = Math.round(timeline.duration * FPS);
    // The end of the first scene says more about a video than its empty first frame.
    const posterAt = Math.round(Math.max(0, timeline.scenes[0].duration - 0.6) * FPS);
    let poster: Blob | null = null;
    let same = -1;
    const cuts = new Set(timeline.scenes.map((s) => Math.round((s.start + s.duration) * FPS) - 1));
    let drawn = 0;
    for (let k = 0; k < frames; k += 1) {
      const t = k / FPS;
      if (k === 0 || t >= same) {
        await player.seek(t);
        same = await player.nextChange(t);
        if (await camera.shoot()) drawn += 1;
      }
      if (cuts.has(k)) {
        const broken = await player.broken();
        if (broken) throw new Error(`Scene ${broken.scene}, ${broken.block}: ${broken.message}`);
      }
      if (k === posterAt) poster = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.86));
      await picture.add(k / FPS, 1 / FPS);
      if (k % 6 === 0) onProgress(k, frames);
    }
    picture.close();
    await inTime(Promise.resolve(spoken).then(() => output.finalize()));
    onProgress(frames, frames);
    return { video: new Blob([target.buffer!], { type: "video/mp4" }), poster: poster!, captions: toSrt(timeline.captions), seconds: timeline.duration, frames, drawn, codec };
  } catch (err) {
    await output.cancel().catch(() => undefined);
    throw err;
  }
}

declare global {
  interface Window {
    studioExport: typeof makeFile;
  }
}
window.studioExport = makeFile;

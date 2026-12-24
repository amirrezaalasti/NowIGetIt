/** Podcasts, quizzes and labs kept in this browser, like videos. The server writes; episodes are recorded and joined here. */
import { requestLearn, type LearnGenerateOptions, type LearnItemDetail, type PipelineEvent, type PodcastScript } from "@/lib/api";
import { all, filesOf, keep, one, packed, put, unpacked, within, type FileRow } from "@/lib/device-db";
import { request } from "@/lib/studio-server";
import { sourceTexts } from "@/lib/studio-device";

/** The sound of an episode is a file of its own; only the first version kept it in here. */
type Kept = { id: string; at: number; item: LearnItemDetail; audio?: Blob };
type Told = (event: PipelineEvent) => void;

/** Silence between two lines of an episode, in seconds. */
const GAP = 0.28;

type Sound = { rate: number; channels: number; data: Uint8Array<ArrayBuffer> };

/** The samples inside a WAV file, or null for any other kind. */
export function samples(bytes: Uint8Array<ArrayBuffer>): Sound | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const word = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (bytes.length < 44 || word(0) !== "RIFF" || word(8) !== "WAVE") return null;
  let rate = 0;
  let channels = 0;
  for (let at = 12; at + 8 <= bytes.length; ) {
    const size = view.getUint32(at + 4, true);
    if (word(at) === "fmt ") {
      if (view.getUint16(at + 8, true) !== 1 || view.getUint16(at + 22, true) !== 16) return null;
      channels = view.getUint16(at + 10, true);
      rate = view.getUint32(at + 12, true);
    } else if (word(at) === "data") return rate ? { rate, channels, data: bytes.subarray(at + 8, Math.min(bytes.length, at + 8 + size)) } : null;
    at += 8 + size + (size % 2);
  }
  return null;
}

export function joined(sounds: Sound[]): Blob {
  const { rate, channels } = sounds[0];
  const gap = new Uint8Array(Math.round(rate * GAP) * channels * 2);
  const parts = sounds.flatMap((s) => [s.data, gap]);
  const size = parts.reduce((n, p) => n + p.length, 0);
  const head = new DataView(new ArrayBuffer(44));
  const write = (at: number, text: string) => [...text].forEach((c, i) => head.setUint8(at + i, c.charCodeAt(0)));
  write(0, "RIFF");
  head.setUint32(4, 36 + size, true);
  write(8, "WAVEfmt ");
  head.setUint32(16, 16, true);
  head.setUint16(20, 1, true);
  head.setUint16(22, channels, true);
  head.setUint32(24, rate, true);
  head.setUint32(28, rate * channels * 2, true);
  head.setUint16(32, channels * 2, true);
  head.setUint16(34, 16, true);
  write(36, "data");
  head.setUint32(40, size, true);
  return new Blob([head.buffer, ...parts], { type: "audio/wav" });
}

/** Any other kind, such as MP3, decoded by the browser. */
async function decoded(file: Blob): Promise<Sound> {
  const rate = 24_000;
  const heard = await new OfflineAudioContext(1, 1, rate).decodeAudioData(await file.arrayBuffer());
  const sides = Array.from({ length: heard.numberOfChannels }, (_, n) => heard.getChannelData(n));
  const out = new DataView(new ArrayBuffer(heard.length * 2));
  for (let i = 0; i < heard.length; i += 1) {
    const level = sides.reduce((sum, side) => sum + side[i], 0) / sides.length;
    out.setInt16(i * 2, Math.max(-1, Math.min(1, level)) * 32_767, true);
  }
  return { rate, channels: 1, data: new Uint8Array(out.buffer) };
}

/** One recording from many. MP3 files put one after the other stop after the first in Safari. */
async function together(files: Blob[]): Promise<Blob> {
  const plain = await Promise.all(files.map(async (f) => samples(new Uint8Array(await f.arrayBuffer()))));
  const alike = plain.every((s) => s !== null && s.rate === plain[0]!.rate && s.channels === plain[0]!.channels);
  return joined(alike ? (plain as Sound[]) : await Promise.all(files.map(decoded)));
}

/** Records every line, a few at once, and puts them together. */
async function record(script: PodcastScript, voices: { host: string; guide: string }, told: Told, signal?: AbortSignal): Promise<{ audio: Blob; script: PodcastScript; seconds: number }> {
  const lines = script.chapters.flatMap((c, chapter) => c.lines.filter((l) => l.text.trim()).map((l) => ({ chapter, text: l.text.trim(), voice: l.speaker === "host" ? voices.host : voices.guide })));
  const made: Array<{ files: Blob[]; seconds: number }> = [];
  let next = 0;
  let done = 0;
  const one = async () => {
    for (let n = next++; n < lines.length; n = next++) {
      signal?.throwIfAborted();
      // The voice service takes up to 600 characters at a time.
      const pieces = lines[n].text.match(/[\s\S]{1,590}(?=\s|$)|[\s\S]{1,590}/g)!;
      const files: Blob[] = [];
      let seconds = 0;
      for (const text of pieces) {
        const res = await request("/device/say", { method: "POST", body: JSON.stringify({ text: text.trim(), voice: lines[n].voice }), signal });
        files.push(await res.blob());
        seconds += Number(res.headers.get("X-Seconds")) + GAP;
      }
      made[n] = { files, seconds };
      done += 1;
      told({ type: "tts", message: `Recorded ${done} of ${lines.length} lines` });
    }
  };
  await Promise.all([one(), one(), one()]);
  const audio = await together(made.flatMap((m) => m.files));
  let at = 0;
  const chapters = script.chapters.map((c, n) => {
    const length = lines.reduce((sum, l, i) => (l.chapter === n ? sum + made[i].seconds : sum), 0);
    at += length;
    return { ...c, start_seconds: at - length, duration_seconds: length };
  });
  return { audio, script: { ...script, chapters }, seconds: at };
}

export async function makeLearnItem(options: LearnGenerateOptions, told: Told, signal?: AbortSignal): Promise<void> {
  const { source_doc_ids: ids = [], ...rest } = options;
  const attached = (await sourceTexts(ids)).map(({ title, text }) => ({ title, text }));
  let item: LearnItemDetail | undefined;
  await requestLearn({ ...rest, attached, record: false }, (event) => {
    if (event.type === "result" && event.data && "payload" in event.data) item = event.data as LearnItemDetail;
    else told(event);
  }, signal);
  if (!item) return;
  const kept: Kept = { id: item.id, at: Date.now(), item };
  const script = item.payload.script as PodcastScript | undefined;
  let audio: Blob | undefined;
  // The words are kept first, so a voice that fails does not lose them.
  await put("learn", kept);
  keep();
  if (item.kind === "podcast" && script) {
    const guide = options.tts_voice || "Kore";
    try {
      const made = await record(script, { guide, host: options.style === "dialogue" ? options.partner_voice || guide : guide }, told, signal);
      await put("files", { video: item.id, name: "audio", ...(await packed(made.audio)), at: kept.at, seconds: made.seconds } satisfies FileRow);
      audio = made.audio;
      item = kept.item = { ...item, payload: { ...item.payload, script: made.script, duration_seconds: made.seconds, audio_skipped: false } };
      await put("learn", kept);
    } catch (e) {
      if (signal?.aborted) throw e;
      told({ type: "error", message: `The episode is written, but it has no sound. ${(e as Error).message}` });
    }
  }
  told({ type: "result", message: "Ready.", data: shown(kept, audio) as unknown as Record<string, unknown> });
}

const urls = new Map<string, string>();
function shown({ item, at }: Kept, audio?: Blob): LearnItemDetail {
  if (!audio) return item;
  const key = `${item.id}/${at}/${audio.size}`;
  if (!urls.has(key)) urls.set(key, URL.createObjectURL(audio));
  return { ...item, payload: { ...item.payload, audio_url: urls.get(key) } };
}

export async function learnItem(id: string): Promise<LearnItemDetail> {
  const kept = await one<Kept>("learn", id);
  if (!kept) throw new Error("This is not on this device. It is kept in the browser it was made in.");
  const sound = await one<FileRow>("files", [id, "audio"]);
  return shown(kept, sound ? unpacked(sound) : kept.audio);
}
export const learnItems = async () => (await all<Kept>("learn")).sort((a, b) => b.at - a.at).map(({ id, at, item }) => ({ id, at, kind: item.kind, title: item.title }));
export const dropLearnItem = (id: string) =>
  within<void>(["learn", "files"], "readwrite", (store) => {
    store("learn").delete(id);
    store("files").delete(filesOf(id));
  });

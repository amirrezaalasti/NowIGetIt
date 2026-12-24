/**
 * Entry point of stage.html. The editor drives it with messages from the parent
 * window; the renderer calls `window.studio` directly.
 */
import "./player.css";
import { Player, type PlayerInput } from "./player";
import { beatKey, sceneAt } from "../timeline";

const host = document.getElementById("host")!;
const player = new Player(host);

type LoadMessage = PlayerInput & { audio?: Record<string, string>; t?: number };

let audio: Record<string, string> = {};
let context: AudioContext | null = null;
let sources: AudioBufferSourceNode[] = [];
const buffers = new Map<string, Promise<AudioBuffer | null>>();
let playing = false;
let from = 0;
let clock = 0;
let now = 0;
let run = 0;

function fit() {
  if (!player.spec) return;
  const [w, h] = player.size;
  const k = Math.min(innerWidth / w, innerHeight / h);
  host.style.transform = `translate(${(innerWidth - w * k) / 2}px, ${(innerHeight - h * k) / 2}px) scale(${k})`;
}
addEventListener("resize", fit);

const tell = (m: object) => parent !== window && parent.postMessage({ studio: true, ...m }, location.origin);

function decode(url: string): Promise<AudioBuffer | null> {
  let b = buffers.get(url);
  if (!b) {
    b = fetch(url)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((data) => context!.decodeAudioData(data))
      .catch(() => null);
    buffers.set(url, b);
  }
  return b;
}

function silence() {
  for (const s of sources) {
    try {
      s.stop();
    } catch {
      /* it had already finished */
    }
  }
  sources = [];
}

function pause() {
  playing = false;
  run += 1;
  silence();
  tell({ kind: "state", playing: false, t: now });
}

async function play(t: number) {
  const mine = ++run;
  silence();
  // Browsers hold back sound until someone clicks, and its clock with it, so a
  // silent video runs on the ordinary clock.
  const sound = Object.keys(audio).length > 0;
  if (sound) {
    context ??= new AudioContext();
    await context.resume().catch(() => undefined);
  }
  const seconds = () => (sound ? context!.currentTime : performance.now() / 1000);
  const lines = player.timeline.scenes.flatMap((scene, i) =>
    scene.beats.map((beat) => ({ url: audio[beatKey(player.spec.scenes[i].id, beat.id)], at: scene.start + beat.start })),
  );
  const ready = await Promise.all(lines.map(async (l) => ({ ...l, buffer: l.url ? await decode(l.url) : null })));
  await player.seek(t);
  if (mine !== run) return;
  from = t;
  clock = seconds();
  for (const { buffer, at } of ready) {
    if (!buffer || !context || at + buffer.duration <= t) continue;
    const node = context.createBufferSource();
    node.buffer = buffer;
    node.connect(context.destination);
    node.start(clock + Math.max(0, at - t), Math.max(0, t - at));
    sources.push(node);
  }
  playing = true;
  tell({ kind: "state", playing: true, t });
  let scene = -1;
  let last = 0;
  const frame = async () => {
    if (mine !== run) return;
    now = Math.min(player.timeline.duration, from + seconds() - clock);
    const i = sceneAt(player.timeline, now);
    if (i !== scene) {
      scene = i;
      player.preload(i + 1);
    }
    await player.seek(now);
    if (mine !== run) return;
    if (performance.now() - last > 80) {
      last = performance.now();
      tell({ kind: "time", t: now });
    }
    if (now >= player.timeline.duration) {
      pause();
      tell({ kind: "ended" });
    } else requestAnimationFrame(() => void frame());
  };
  void frame();
}

async function load(m: LoadMessage) {
  const again = playing;
  pause();
  audio = m.audio ?? {};
  const timeline = player.load(m);
  fit();
  now = Math.min(m.t ?? now, Math.max(0, timeline.duration - 0.05));
  await player.seek(now);
  tell({ kind: "loaded", timeline, t: now });
  if (again) void play(now);
}

/** The encoder is large, so it is fetched only by people who export. */
let exporter: Promise<void> | null = null;
const loadExporter = () =>
  (exporter ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = new URL("./export.js", document.baseURI).href;
    script.onload = () => resolve();
    script.onerror = () => {
      exporter = null;
      reject(new Error("The video encoder could not be loaded. Check your connection and try again."));
    };
    document.head.append(script);
  }));

async function exportFile(height: 480 | 720 | 1080) {
  pause();
  await loadExporter();
  const made = await window.studioExport(player, { height, audio }, (done, total) => tell({ kind: "export-progress", done, total }));
  tell({ kind: "exported", ...made });
}

addEventListener("message", (e) => {
  if (e.source !== parent || e.origin !== location.origin || !e.data?.studio) return;
  const m = e.data as { kind: string; t?: number; height?: 480 | 720 | 1080 } & LoadMessage;
  const guard = (p: Promise<unknown>) => p.catch((err: Error) => tell({ kind: "error", message: err.message }));
  if (m.kind === "load") void guard(load(m));
  else if (m.kind === "play") void guard(play(m.t ?? (now >= player.timeline.duration - 0.05 ? 0 : now)));
  else if (m.kind === "pause") pause();
  else if (m.kind === "seek") {
    if (playing) void guard(play(m.t ?? 0));
    else {
      now = m.t ?? 0;
      void guard(player.seek(now));
    }
  } else if (m.kind === "inspect") void guard(player.inspect().then((issues) => tell({ kind: "layout", issues })));
  else if (m.kind === "export") void exportFile(m.height ?? 1080).catch((err: Error) => tell({ kind: "export-failed", message: err.message }));
});

declare global {
  interface Window {
    studio: Player;
  }
}
window.studio = player;
tell({ kind: "ready" });

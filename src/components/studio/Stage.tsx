"use client";

import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from "react";
import { getApiToken } from "@/lib/api";
import { clock, pictureOf, withToken, type StudioVideo } from "@/lib/studio";
import type { VideoSpec } from "@/studio/spec";
import type { Timeline } from "@/studio/timeline";
import { Button, Icon, Note } from "./ui";

/** `playFrom`: where Play starts, when a still further on shows the scene better. */
export type StageHandle = { seek(t: number, playFrom?: number): void };
type FromStage = { studio: true; kind: string; t?: number; playing?: boolean; timeline?: Timeline; issues?: Fit[]; message?: string };
export type Fit = { scene: string; block?: string; message: string };

const RATIO = { "16:9": "16 / 9", "9:16": "9 / 16", "1:1": "1 / 1" };

/** The video, played live from the document. Nothing is rendered to see it. */
export function Stage({ ref, spec, video, onTime }: { ref?: Ref<StageHandle>; spec: VideoSpec; video: StudioVideo; onTime: (t: number, playing: boolean) => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState("");
  const playFrom = useRef<number | undefined>(undefined);
  const place = useRef<{ scene: string; into: number } | null>(null);
  const timeline = video.report?.timeline;
  const length = timeline?.duration ?? 0;
  const shape = JSON.stringify(timeline?.scenes.map((s) => [s.id, s.start, s.duration]) ?? []);

  const send = useCallback((m: object) => frame.current?.contentWindow?.postMessage({ studio: true, ...m }, location.origin), []);

  // What the picture and sound depend on; confirming a fact must not restart it.
  const picture = useMemo(
    () => pictureOf({ spec, voice: video.voice, pictures: video.pictures }),
    [spec, video.voice, video.pictures],
  );

  const heard = useRef(onTime);
  const scenes = useRef(timeline?.scenes);
  useEffect(() => {
    heard.current = onTime;
    scenes.current = timeline?.scenes;
  });
  const show = useCallback((to: number, isPlaying: boolean) => {
    setT(to);
    const on = scenes.current?.findLast((s) => to >= s.start - 0.001);
    place.current = on ? { scene: on.id, into: to - on.start } : null;
    heard.current(to, isPlaying);
  }, []);
  useEffect(() => {
    const listen = (e: MessageEvent<FromStage>) => {
      if (e.source !== frame.current?.contentWindow || e.origin !== location.origin || !e.data?.studio) return;
      const m = e.data;
      if (m.kind === "ready") setReady(true);
      else if (m.kind === "time" || m.kind === "state" || m.kind === "loaded") {
        if (m.kind === "loaded") {
          setLoaded(true);
          setError("");
        }
        if (m.kind === "state") setPlaying(Boolean(m.playing));
        show(playFrom.current ?? m.t ?? 0, m.kind === "time" || Boolean(m.playing));
      } else if (m.kind === "error") setError(m.message ?? "This scene could not be drawn.");
    };
    addEventListener("message", listen);
    // The frame may have finished loading before this ran.
    if (frame.current?.contentWindow && "studio" in frame.current.contentWindow) listen({ source: frame.current.contentWindow, origin: location.origin, data: { studio: true, kind: "ready" } } as MessageEvent<FromStage>);
    return () => removeEventListener("message", listen);
  }, [show]);

  useEffect(() => {
    if (!ready) return;
    let gone = false;
    // Lengths change with every edit, so the place to return to is a moment in a
    // scene. A video first opens on its finished first picture, not an empty frame.
    const scenes = JSON.parse(shape) as Array<[string, number, number]>;
    const back = scenes.find(([id]) => id === place.current?.scene) ?? scenes[0];
    const still = !place.current || playFrom.current !== undefined;
    const t = back && back[1] + (still ? back[2] - 0.35 : Math.min(place.current!.into, back[2] - 0.35));
    if (back && still) playFrom.current = back[1];
    const data = JSON.parse(picture) as { spec: VideoSpec; lines: StudioVideo["voice"]["lines"]; pictures: Record<string, string> };
    void getApiToken().then((token) => {
      if (gone) return;
      const link = (path: string) => withToken(path, token);
      const each = <T,>(from: Record<string, T>, f: (v: T) => string | number) => Object.fromEntries(Object.entries(from).map(([k, v]) => [k, f(v)]));
      send({ kind: "load", spec: data.spec, voice: each(data.lines, (l) => l.seconds), audio: each(data.lines, (l) => link(l.url)), assets: each(data.pictures, link), t });
    });
    return () => {
      gone = true;
    };
  }, [ready, picture, send, shape]);

  const seek = useCallback(
    (to: number, from?: number) => {
      // Shown further on than it says: the position is where Play will start.
      playFrom.current = playing ? undefined : from;
      show(from ?? to, false);
      send({ kind: "seek", t: playing ? (from ?? to) : to });
    },
    [playing, send, show],
  );
  useImperativeHandle(ref, () => ({ seek }), [seek]);
  const toggle = useCallback(() => {
    send(playing ? { kind: "pause" } : { kind: "play", t: playFrom.current });
    playFrom.current = undefined;
  }, [playing, send]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const on = e.target as HTMLElement;
      if (e.code !== "Space" || on.closest("input, textarea, select, button, a, dialog, [contenteditable]")) return;
      e.preventDefault();
      toggle();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [toggle]);

  return (
    <div ref={box} className="flex min-h-0 flex-col gap-2 bg-[var(--bg-deep)] [&:fullscreen]:justify-center [&:fullscreen]:p-4">
      <div className="mx-auto w-full overflow-hidden rounded-xl border border-[var(--line)]" style={{ aspectRatio: RATIO[spec.aspect], maxWidth: `min(100%, ${{ "16:9": 78, "1:1": 46, "9:16": 28 }[spec.aspect]}vh)` }}>
        <iframe ref={frame} src="/studio/stage.html" title={`Preview of ${spec.title}`} allow="autoplay" className={`block h-full w-full transition-opacity duration-300 ${loaded ? "opacity-100" : "opacity-0"}`} />
      </div>
      {error ? <Note tone="bad">{error}</Note> : null}
      <div className="flex items-center gap-3">
        <Button look="main" onClick={toggle} disabled={!loaded} aria-label={playing ? "Pause" : "Play"} className="h-10 w-10 !px-0">
          <Icon name={playing ? "pause" : "play"} className="h-5 w-5" />
        </Button>
        <div className="relative flex-1">
          <input type="range" min={0} max={Math.max(0.1, length)} step={0.05} value={Math.min(t, length)} disabled={!loaded} onChange={(e) => seek(Number(e.target.value))} aria-label="Position" aria-valuetext={`${clock(t)} of ${clock(length)}`} className="block h-6 w-full cursor-pointer accent-[var(--accent)]" />
          <div aria-hidden className="pointer-events-none absolute inset-x-2 bottom-0 h-1">
            {timeline?.scenes.slice(1).map((s) => <i key={s.id} className="absolute h-1 w-px bg-[var(--ink-muted)]" style={{ left: `${(s.start / length) * 100}%` }} />)}
          </div>
        </div>
        <span className="text-[13px] tabular-nums text-[var(--ink-muted)]">
          {clock(t)} / {timeline?.estimated ? "about " : ""}
          {clock(length)}
        </span>
        <Button look="quiet" small aria-label="Full screen" onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : box.current?.requestFullscreen())}>
          <Icon name="full" />
        </Button>
      </div>
    </div>
  );
}

/** Lays the whole video out in an unseen frame after each change, and reports what does not fit. */
export function FitCheck({ spec, pictures, onFit }: { spec: VideoSpec; pictures: Record<string, string>; onFit: (issues: Fit[]) => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const report = useRef(onFit);
  useEffect(() => {
    report.current = onFit;
  });
  useEffect(() => {
    const listen = (e: MessageEvent<FromStage>) => {
      if (e.source !== frame.current?.contentWindow || e.origin !== location.origin) return;
      if (e.data?.kind === "ready") setReady(true);
      else if (e.data?.kind === "loaded") frame.current?.contentWindow?.postMessage({ studio: true, kind: "inspect" }, location.origin);
      else if (e.data?.kind === "layout") report.current(e.data.issues ?? []);
    };
    addEventListener("message", listen);
    return () => removeEventListener("message", listen);
  }, []);
  useEffect(() => {
    if (!ready) return;
    const later = setTimeout(() => {
      void getApiToken().then((token) => {
        const assets = Object.fromEntries(Object.entries(pictures).map(([k, v]) => [k, withToken(v, token)]));
        frame.current?.contentWindow?.postMessage({ studio: true, kind: "load", spec, assets }, location.origin);
      });
    }, 900);
    return () => clearTimeout(later);
  }, [ready, spec, pictures]);
  return <iframe ref={frame} src="/studio/stage.html" title="Layout check" aria-hidden tabIndex={-1} className="pointer-events-none fixed left-0 top-0 h-px w-px opacity-0" />;
}

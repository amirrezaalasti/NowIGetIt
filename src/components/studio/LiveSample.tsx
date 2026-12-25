"use client";

import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { studio } from "@/lib/studio";
import { ON_DEVICE } from "@/lib/where";
import { THEME_INFO } from "@/studio/themes";
import { LOOKS, type LookName } from "./LookPicker";
import { Button, Icon, Note, Spinner } from "./ui";

/** `still` is a moment worth showing, in seconds, while the video waits to be reached. */
const SAMPLES = {
  bread: { label: "Why bread rises", who: "Anyone", still: 24, spec: () => import("@/studio/examples/everyday.json") },
  tyre: { label: "Change a flat tyre", who: "Anyone", still: 12.5, spec: () => import("@/studio/examples/tyre.json") },
  crispr: { label: "Gene editing", who: "Anyone", still: 29, spec: () => import("@/studio/examples/crispr.json") },
  descent: { label: "Gradient descent", who: "Student", still: 28, spec: () => import("@/studio/examples/gradient-descent.json") },
};
type Sample = keyof typeof SAMPLES;
type FromStage = { studio?: true; kind: string; playing?: boolean };

type Props = {
  start?: Sample;
  /** Set by the page around it, which then hears about every choice through `onPick`. */
  value?: Sample;
  onPick?: (sample: Sample) => void;
  /** The video has come into view and starts to play. */
  onSeen?: () => void;
};

/** A real video, drawn in the page by the same engine that exports it. Needs no account and no server. */
export function LiveSample({ start = "bread", value, onPick, onSeen }: Props) {
  const router = useRouter();
  const { status } = useSession();
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [own, setOwn] = useState<Sample>(start);
  const sample = value ?? own;
  const drawn = useRef(sample);
  const [look, setLook] = useState<LookName | null>(null);
  const [shown, setShown] = useState<LookName | null>(null);
  const [near, setNear] = useState(false);
  const [ready, setReady] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // What the visitor wants, as opposed to what is happening while it is off screen.
  const wanted = useRef(true);
  const seen = useRef(false);
  const drawing = useRef(false);
  const started = useRef(false);

  const send = useCallback((m: object) => frame.current?.contentWindow?.postMessage({ studio: true, ...m }, location.origin), []);
  const load = useCallback(async () => {
    // The files leave out whatever is a default; the schema puts it back.
    const [{ VideoSpec }, file] = await Promise.all([import("@/studio/spec"), SAMPLES[sample].spec()]);
    const spec = VideoSpec.parse(file.default);
    return { ...spec, theme: look ?? spec.theme };
  }, [sample, look]);

  const cameIntoView = useEffectEvent(() => onSeen?.());
  const play = useCallback(() => {
    send({ kind: "play", ...(started.current ? {} : { t: 0 }) });
    started.current = true;
  }, [send]);
  const isDrawn = useEffectEvent(() => {
    drawing.current = true;
    if (wanted.current && seen.current) play();
    else if (!started.current) send({ kind: "seek", t: SAMPLES[sample].still });
  });

  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) wanted.current = false;
    const watch = new IntersectionObserver(
      ([e]) => {
        seen.current = e.isIntersecting;
        if (e.isIntersecting) cameIntoView();
        if (!e.isIntersecting) send({ kind: "pause" });
        else if (wanted.current && drawing.current) play();
      },
      // Half of it, so that a glimpse while the page is still settling does not start it.
      { threshold: 0.5 },
    );
    watch.observe(box.current!);
    // Fetched a little early, so it is drawn by the time it is reached.
    const approach = new IntersectionObserver(([e]) => e.isIntersecting && setNear(true), { rootMargin: "400px" });
    approach.observe(box.current!);
    const listen = (e: MessageEvent<FromStage>) => {
      if (e.source !== frame.current?.contentWindow || e.origin !== location.origin || !e.data?.studio) return;
      const { kind } = e.data;
      if (kind === "ready") setReady(true);
      else if (kind === "loaded") {
        setLoaded(true);
        isDrawn();
      } else if (kind === "state") setPlaying(Boolean(e.data.playing));
      else if (kind === "ended") setTimeout(() => wanted.current && seen.current && send({ kind: "play", t: 0 }), 1800);
    };
    addEventListener("message", listen);
    return () => {
      watch.disconnect();
      approach.disconnect();
      removeEventListener("message", listen);
    };
  }, [send, play]);

  useEffect(() => {
    if (!ready) return;
    let gone = false;
    if (drawn.current !== sample) send({ kind: "seek", t: 0 });
    drawn.current = sample;
    void load().then((spec) => {
      if (gone) return;
      setShown(spec.theme);
      send({ kind: "load", spec });
    });
    return () => {
      gone = true;
    };
  }, [ready, load, send, sample]);

  function pick(next: Sample) {
    setOwn(next);
    onPick?.(next);
    setLook(null);
  }
  function toggle() {
    wanted.current = !playing;
    if (playing) send({ kind: "pause" });
    else play();
  }
  async function open() {
    setBusy(true);
    setError("");
    try {
      router.push(`/studio/${(await studio.open(await load())).id}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div ref={box} className="overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--bg-mid)] shadow-[0_40px_80px_-50px_rgba(0,0,0,0.6)]">
      <div role="tablist" aria-label="Sample videos" className="flex gap-1 overflow-x-auto border-b border-[var(--line)] p-2 [scrollbar-width:none]">
        {(Object.keys(SAMPLES) as Sample[]).map((s) => (
          <button
            key={s}
            type="button"
            role="tab"
            aria-selected={s === sample}
            onClick={() => pick(s)}
            className={`shrink-0 rounded-lg px-3 py-1.5 text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${s === sample ? "bg-[var(--bg-lift)] text-[var(--ink)]" : "text-[var(--ink-muted)] hover:text-[var(--ink)]"}`}
          >
            {SAMPLES[s].label}
          </button>
        ))}
      </div>
      <div className="relative aspect-video w-full bg-[var(--surface)]">
        {near ? <iframe ref={frame} src="/studio/stage.html" title={`Sample video: ${SAMPLES[sample].label}`} tabIndex={-1} className={`h-full w-full transition-opacity duration-500 ${loaded ? "opacity-100" : "opacity-0"}`} /> : null}
      </div>
      <div className="flex items-center gap-3 px-3 py-3">
        <Button look="main" aria-label={playing ? "Pause" : "Play"} disabled={!loaded} onClick={toggle} className="h-10 w-10 !px-0">
          <Icon name={playing ? "pause" : "play"} className="h-5 w-5" />
        </Button>
        <div role="radiogroup" aria-label="Look" className="flex min-w-0 flex-1 flex-wrap gap-1.5">
          {LOOKS.map((l) => (
            <button
              key={l}
              type="button"
              role="radio"
              aria-checked={l === shown}
              aria-label={THEME_INFO[l].label}
              title={THEME_INFO[l].label}
              onClick={() => setLook(l)}
              className={`grid h-7 w-7 place-items-center rounded-full border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-mid)] ${l === shown ? "scale-110 border-[var(--ink)]" : "border-[var(--line)] hover:scale-110"}`}
              style={{ background: THEME_INFO[l].colors.bg }}
            >
              <span className="h-3 w-3 rounded-full" style={{ background: THEME_INFO[l].colors.accent }} />
            </button>
          ))}
        </div>
        <span className="hidden text-[13px] text-[var(--ink-muted)] sm:inline">{shown ? THEME_INFO[shown].label : ""}</span>
        {ON_DEVICE || status === "authenticated" ? (
          <Button small onClick={() => void open()} disabled={busy}>
            {busy ? <Spinner /> : null} Edit a copy
          </Button>
        ) : null}
      </div>
      {error ? (
        <div className="px-3 pb-3">
          <Note tone="bad">{error}</Note>
        </div>
      ) : null}
    </div>
  );
}

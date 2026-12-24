"use client";

import { useEffect, useRef, useState } from "react";
import { SegmentedControl } from "@/components/SegmentedControl";
import { YoutubePublishButton } from "@/components/YoutubePublishButton";
import type { MadeFile } from "@/lib/studio-export";
import { clock, signed, type Resolution, type StudioOptions, type StudioVideo } from "@/lib/studio";
import { Button, FIELD, Icon, Label, Note, Spinner } from "./ui";

const QUALITY = [
  { id: "480p", label: "Quick look" },
  { id: "720p", label: "Good" },
  { id: "1080p", label: "Best" },
] as const;

export function Bar({ done, total }: { done?: number; total?: number }) {
  const share = total ? Math.min(1, (done ?? 0) / total) : 0;
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-strong)]" role="progressbar" aria-valuemin={0} aria-valuemax={total || 1} aria-valuenow={done ?? 0}>
      <div className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-500" style={{ width: `${Math.max(4, share * 100)}%` }} />
    </div>
  );
}

export function VoiceSelect({ options, value, disabled, onChange }: { options: StudioOptions; value: string; disabled?: boolean; onChange: (voice: string) => void }) {
  return (
    <select aria-label="Voice" value={value || options.default_voice} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={`${FIELD} !w-auto !py-1.5`}>
      {options.voices.map((v) => (
        <option key={v.id} value={v.id}>
          {v.label}
        </option>
      ))}
    </select>
  );
}

/** A file being made, or made, in this browser. */
export type Here = { making?: { done: number; total: number; since: number }; file?: MadeFile; resolution?: Resolution; fresh?: boolean; error?: string };

function timeLeft({ done, total, since }: NonNullable<Here["making"]>, now: number): string {
  if (!done || now - since < 1500) return "Drawing the video";
  const seconds = ((now - since) / 1000 / done) * (total - done);
  return seconds > 90 ? `About ${Math.round(seconds / 60)} minutes left` : seconds > 8 ? `About ${Math.ceil(seconds / 5) * 5} seconds left` : "Almost done";
}

function TimeLeft({ making }: { making: NonNullable<Here["making"]> }) {
  const [now, setNow] = useState(making.since);
  useEffect(() => {
    const every = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(every);
  }, []);
  return <>{timeLeft(making, now)}</>;
}

export function Export({ video, options, here, open, onClose, onMake, onStop, onProblems, onFacts }: { video: StudioVideo; options: StudioOptions | null; here: Here; open: boolean; onClose: () => void; onMake: (resolution: Resolution, voice: string) => void; onStop: () => void; onProblems: () => void; onFacts: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  const [spoken, setSpoken] = useState<boolean | null>(null);
  const [voice, setVoice] = useState("");
  // A phone makes and shares a smaller file far sooner.
  const [quality, setQuality] = useState<Resolution>(() => (typeof window !== "undefined" && matchMedia("(pointer: coarse)").matches ? "720p" : "1080p"));
  const [links, setLinks] = useState({ of: "", video: "", captions: "", poster: "" });
  useEffect(() => {
    if (open && !box.current?.open) box.current?.showModal();
    if (!open && box.current?.open) box.current.close();
  }, [open]);

  const { render, work } = video;
  const key = `${render.url ?? ""}${render.captions ?? ""}`;
  useEffect(() => {
    if (!open || !render.url || links.of === key) return;
    let gone = false;
    void Promise.all([signed(render.url), signed(render.captions), signed(render.poster)]).then(([file, captions, poster]) => !gone && setLinks({ of: key, video: file, captions, poster }), () => undefined);
    return () => {
      gone = true;
    };
  }, [open, key, links.of, render.url, render.captions, render.poster]);

  const [mine, setMine] = useState({ video: "", captions: "", poster: "" });
  const made = here.file;
  useEffect(() => {
    if (!made) return;
    const urls = { video: URL.createObjectURL(made.video), captions: made.captions ? URL.createObjectURL(new Blob([made.captions], { type: "text/plain" })) : "", poster: URL.createObjectURL(made.poster) };
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the links must be let go again with the file
    setMine(urls);
    return () => Object.values(urls).forEach((url) => url && URL.revokeObjectURL(url));
  }, [made]);
  const file = made
    ? { ...mine, stale: !here.fresh, seconds: made.seconds, resolution: here.resolution, server: false }
    : render.url
      ? { ...(links.of === key ? links : { video: "", captions: "", poster: "" }), stale: render.state === "stale", seconds: render.seconds, resolution: render.resolution, server: true }
      : null;

  const canSpeak = Boolean(options?.can_speak);
  const withVoice = spoken ?? canSpeak;
  const chosen = voice || video.voice.name || options?.default_voice || "";
  const errors = video.report?.issues.filter((i) => i.level === "error").length ?? 0;
  const open_ = video.report?.claims.filter((c) => c.status === "unconfirmed").length ?? 0;
  const making = Boolean(here.making) || work?.kind === "render" || work?.kind === "voice";
  const missing = chosen === video.voice.name ? video.voice.missing_characters : (video.spec?.scenes.flatMap((s) => s.beats.map((b) => b.say.trim().length)).reduce((a, b) => a + b, 0) ?? 0);
  const name = (video.title || "video").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").toLowerCase() || "video";

  return (
    <dialog
      ref={box}
      onClose={onClose}
      onClick={(e) => e.target === box.current && onClose()}
      aria-labelledby="export-title"
      className="m-auto w-[min(34rem,calc(100vw-2rem))] rounded-2xl border border-[var(--line)] bg-[var(--bg-mid)] p-0 text-[var(--ink)] shadow-2xl backdrop:bg-black/60"
    >
      <div className="flex flex-col gap-5 p-5 sm:p-6">
        <div className="flex items-center justify-between gap-4">
          <h2 id="export-title" className="font-[family-name:var(--font-display)] text-2xl font-semibold tracking-[-0.02em]">
            Export
          </h2>
          <Button look="quiet" small aria-label="Close" onClick={onClose}>
            <Icon name="close" />
          </Button>
        </div>

        {file && !making ? (
          <section className="flex flex-col gap-3">
            {file.video ? <video key={file.video} src={file.video} poster={file.poster || undefined} controls playsInline className={`max-h-[42vh] w-full rounded-xl border border-[var(--line)] bg-black ${file.stale ? "opacity-60" : ""}`} /> : <div className="aspect-video w-full rounded-xl bg-[var(--surface)]" />}
            {file.stale ? <Note>You have changed the video since this file was made. Make it again to include the changes.</Note> : null}
            <div className="flex flex-wrap items-center gap-2">
              <a href={file.video || undefined} download={`${name}.mp4`} className="inline-flex min-h-10 items-center rounded-full bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--on-accent)] hover:brightness-110">
                Download video
              </a>
              {file.captions ? (
                <a href={file.captions} download={`${name}.srt`} className="inline-flex min-h-10 items-center rounded-full border border-[var(--line)] px-4 text-sm hover:border-[var(--accent)]">
                  Captions file
                </a>
              ) : null}
              {file.server ? <YoutubePublishButton jobId={video.id} title={video.title} disabled={file.stale} /> : null}
              <span className="ml-auto text-[13px] text-[var(--ink-muted)]">
                {file.seconds ? clock(file.seconds) : null} {file.resolution}
              </span>
            </div>
            {file.server ? null : <p className="text-[13px] text-[var(--ink-muted)]">This file is only on this device. Download it before you leave the page.</p>}
          </section>
        ) : null}

        {making ? (
          <section className="flex flex-col gap-3" aria-live="polite">
            <p className="flex items-center gap-2.5">
              <Spinner /> {here.making ? <TimeLeft making={here.making} /> : work!.message}
            </p>
            <Bar done={here.making?.done ?? work?.done} total={here.making?.total ?? work?.total} />
            <div className="flex items-center justify-between gap-3">
              <p className="text-[13px] text-[var(--ink-muted)]">{video.on_device ? "Made on your device. Keep this page open; you can close this box." : "You can close this and keep going."}</p>
              <Button small onClick={onStop}>
                Stop
              </Button>
            </div>
          </section>
        ) : (
          <section className={`flex flex-col gap-5 ${file ? "border-t border-[var(--line)] pt-5" : ""}`}>
            <div className="flex flex-col gap-2">
              <Label>Sound</Label>
              <div className="flex flex-wrap items-center gap-3">
                <SegmentedControl value={withVoice ? "voice" : "none"} disabled={!canSpeak} options={[{ id: "voice", label: "With a voice" }, { id: "none", label: "Silent" }]} onChange={(v) => setSpoken(v === "voice")} />
                {withVoice && options ? <VoiceSelect options={options} value={chosen} onChange={setVoice} /> : null}
              </div>
              <p className="text-[13px] text-[var(--ink-muted)]">
                {options?.signed_out ? "Sign in to have a voice read it. The words are shown as captions either way." : !canSpeak ? "No voice service is set up. Add a key in Settings to use one." : !withVoice ? "Captions carry the words." : missing ? `${missing.toLocaleString("en")} characters to record. Lines you already have are not recorded again.` : "Every line is already recorded."}
              </p>
            </div>
            <div className="flex flex-col gap-2">
              <Label>Quality</Label>
              <SegmentedControl value={quality} options={[...QUALITY]} onChange={setQuality} />
            </div>
            {errors ? (
              <Note tone="bad">
                {errors === 1 ? "One thing must" : `${errors} things must`} be fixed before export.{" "}
                <button type="button" className="font-semibold underline underline-offset-4" onClick={onProblems}>
                  Show me
                </button>
              </Note>
            ) : open_ ? (
              <Note>
                {open_ === 1 ? "One statement has" : `${open_} statements have`} not been confirmed by anyone.{" "}
                <button type="button" className="text-[var(--accent)] underline underline-offset-4" onClick={onFacts}>
                  Check now
                </button>
              </Note>
            ) : null}
            <Button look="main" className="min-h-12 text-base" disabled={Boolean(errors) || Boolean(work)} onClick={() => onMake(quality, withVoice ? chosen : "")}>
              {file ? "Make it again" : "Make the video"}
            </Button>
          </section>
        )}
        {(here.error || video.error) && !work && !here.making ? <Note tone="bad">{here.error || video.error}</Note> : null}
      </div>
    </dialog>
  );
}

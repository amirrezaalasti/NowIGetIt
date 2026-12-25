"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import { useEffect, useState, type ReactNode } from "react";
import { BrandLogo } from "@/components/BrandLogo";
import { Landing } from "@/components/Landing";
import { SegmentedControl } from "@/components/SegmentedControl";
import { SourceAttachments, readySourceIds, type AttachedSource } from "@/components/SourceAttachments";
import { ON_DEVICE } from "@/lib/where";
import { signed, studio, type StudioListItem, type StudioOptions } from "@/lib/studio";
import type { VideoSpec } from "@/studio/spec";
import { LookPicker, type LookName } from "./LookPicker";
import { Button, FIELD, Icon, Label, Note, Spinner } from "./ui";

const IDEAS: Array<{ text: string; level: VideoSpec["level"] }> = [
  { text: "How to change a flat bicycle tyre", level: "everyone" },
  { text: "Why does bread rise?", level: "everyone" },
  { text: "How does a mortgage work?", level: "everyone" },
  { text: "How gene editing with CRISPR works", level: "everyone" },
  { text: "Why gradient descent follows the slope", level: "student" },
  { text: "How attention works in a transformer", level: "student" },
];
const LEVELS = [
  { id: "everyone", label: "Anyone", hint: "No background needed. Everyday words, hard ones explained on screen." },
  { id: "student", label: "Student", hint: "Knows the basics. Proper names and a worked example." },
  { id: "expert", label: "Expert", hint: "Precise and brief, with notation." },
] as const;
const LENGTHS = [
  { id: "30", label: "30 sec" },
  { id: "60", label: "1 min" },
  { id: "120", label: "2 min" },
  { id: "300", label: "5 min" },
] as const;
const SHAPES = [
  { id: "16:9", label: "Wide", hint: "YouTube, slides" },
  { id: "9:16", label: "Tall", hint: "Shorts, Reels, TikTok" },
  { id: "1:1", label: "Square", hint: "Feeds" },
] as const;

export function Home({ guest }: { guest: boolean }) {
  const { status } = useSession();
  if (status === "unauthenticated" || (guest && status === "loading")) return <Landing />;
  if (status === "loading")
    return (
      <section className="mx-auto flex w-full max-w-3xl flex-1 flex-col items-center justify-center px-6 py-24">
        <BrandLogo size="lg" />
        <p className="mt-6 text-sm text-[var(--ink-muted)]" role="status">
          Loading…
        </p>
      </section>
    );
  return <Composer />;
}

function Composer() {
  const router = useRouter();
  const asked = useSearchParams().get("prompt");
  const [prompt, setPrompt] = useState(asked ?? "");
  const [level, setLevel] = useState<VideoSpec["level"]>("everyone");
  const [length, setLength] = useState<(typeof LENGTHS)[number]["id"]>("60");
  const [shape, setShape] = useState<VideoSpec["aspect"]>("16:9");
  const [look, setLook] = useState<LookName | null>(null);
  const [language, setLanguage] = useState("en");
  const [files, setFiles] = useState<AttachedSource[]>([]);
  const [attach, setAttach] = useState(false);
  const [options, setOptions] = useState<StudioOptions | null>(null);
  const [recent, setRecent] = useState<StudioListItem[] | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let gone = false;
    const show = (e: Error) => !gone && setError(e.message);
    studio.options().then((o) => !gone && setOptions(o), show);
    studio.list().then((v) => !gone && setRecent(v), show);
    return () => {
      gone = true;
    };
  }, []);

  const reading = files.some((f) => f.status === "uploading");
  const ready = Boolean(prompt.trim() || readySourceIds(files).length) && !reading;

  async function go(kind: string, make: () => Promise<{ id: string }>) {
    setBusy(kind);
    setError("");
    try {
      router.push(`/studio/${(await make()).id}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy("");
    }
  }
  const make = () => go("write", () => studio.draft({ prompt: prompt.trim(), level, seconds: Number(length), aspect: shape, language, source_ids: readySourceIds(files), ...(look ? { theme: look } : {}) }));
  const sample = () => go("sample", async () => studio.open((await import("@/studio/examples/everyday.json")).default));

  return (
    <div className="mx-auto w-full max-w-5xl px-4 pb-24 pt-10 sm:px-6 sm:pt-14">
      <h1 className="font-[family-name:var(--font-display)] text-4xl font-semibold leading-tight tracking-[-0.03em] text-[var(--ink)] sm:text-5xl">What should we explain?</h1>

      <form
        className="mt-7 rounded-2xl border border-[var(--line)] bg-[var(--bg-mid)] p-4 shadow-[0_30px_60px_-45px_rgba(0,0,0,0.7)] sm:p-6"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready && !busy) void make();
        }}
      >
        <label className="sr-only" htmlFor="ask">
          What the video should explain
        </label>
        <textarea
          id="ask"
          rows={3}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && ready && !busy) void make();
          }}
          maxLength={8000}
          placeholder="Anything from “how to boil an egg” to a research idea. Say what confuses people about it."
          className="w-full resize-y bg-transparent text-lg leading-relaxed text-[var(--ink)] outline-none placeholder:text-[var(--ink-muted)]/75"
        />
        {!prompt && (
          <ul className="flex flex-wrap gap-1.5" aria-label="Ideas">
            {IDEAS.map((idea) => (
              <li key={idea.text}>
                <Button
                  small
                  onClick={() => {
                    setPrompt(idea.text);
                    setLevel(idea.level);
                  }}
                >
                  {idea.text}
                </Button>
              </li>
            ))}
          </ul>
        )}

        <div className="mt-5 grid gap-x-8 gap-y-5 border-t border-[var(--line)] pt-5 sm:grid-cols-2">
          <div className="flex flex-col gap-2">
            <Label>Who is it for?</Label>
            <SegmentedControl value={level} options={[...LEVELS]} onChange={setLevel} />
            <p className="text-[13px] leading-snug text-[var(--ink-muted)]">{LEVELS.find((l) => l.id === level)!.hint}</p>
          </div>
          <div className="flex flex-col gap-2">
            <Label>How long?</Label>
            <SegmentedControl value={length} options={[...LENGTHS]} onChange={setLength} />
          </div>
          <div className="flex flex-col gap-2">
            <Label>Shape</Label>
            <SegmentedControl value={shape} options={[...SHAPES]} onChange={setShape} />
            <p className="text-[13px] leading-snug text-[var(--ink-muted)]">{SHAPES.find((s) => s.id === shape)!.hint}</p>
          </div>
          <label className="flex flex-col gap-2">
            <Label>Language</Label>
            <select value={language} onChange={(e) => setLanguage(e.target.value)} className={`${FIELD} max-w-60`}>
              {(options?.languages ?? [{ id: "en", label: "English", native_label: "English" }]).map((l) => (
                <option key={l.id} value={l.id}>
                  {l.native_label === l.label ? l.label : `${l.native_label} (${l.label})`}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="mt-6 flex flex-col gap-2">
          <Label>Look</Label>
          <LookPicker auto value={look} onChange={setLook} />
        </div>

        {attach || files.length ? <SourceAttachments items={files} onChange={setFiles} disabled={Boolean(busy)} /> : null}

        {error ? (
          <div className="mt-4">
            <Note tone="bad">{error}</Note>
          </div>
        ) : null}
        {options && !options.can_write ? (
          <div className="mt-4">
            <Note>
              {ON_DEVICE ? "Our own writing model is not available right now." : "No writing model is set up yet."} <Link className="text-[var(--accent)] underline underline-offset-4" href="/settings">Add your own key</Link>, or let{" "}
              <Link className="text-[var(--accent)] underline underline-offset-4" href="/connect">the chat app you already use</Link> write videos here at no extra cost.
            </Note>
          </div>
        ) : null}

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <Button type="submit" look="main" className="min-h-12 px-7 text-base" disabled={!ready || Boolean(busy) || options?.can_write === false}>
            {busy === "write" ? <Spinner /> : null}
            {busy === "write" ? "Starting" : "Make a draft"}
          </Button>
          {!attach && !files.length ? (
            <Button look="quiet" onClick={() => setAttach(true)}>
              <Icon name="clip" /> Use my file
            </Button>
          ) : null}
          <p className="text-[13px] text-[var(--ink-muted)]">You can change everything before you record a voice or export.</p>
        </div>
      </form>

      <section className="mt-12" aria-labelledby="recent">
        <div className="flex items-baseline justify-between gap-4">
          <h2 id="recent" className="font-[family-name:var(--font-display)] text-2xl font-semibold tracking-[-0.02em]">
            Your videos
          </h2>
          <Link href="/library" className="text-sm text-[var(--ink-muted)] underline-offset-4 hover:text-[var(--ink)] hover:underline">
            Library
          </Link>
        </div>
        {recent === null ? (
          <div className="mt-4 h-40 animate-pulse rounded-2xl bg-[var(--surface)] motion-reduce:animate-none" />
        ) : recent.length ? (
          <ul className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
            {recent.slice(0, 8).map((v) => (
              <VideoCard key={v.id} video={v} />
            ))}
          </ul>
        ) : (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-dashed border-[var(--line)] px-5 py-6">
            <p className="max-w-md text-[var(--ink-muted)]">Nothing here yet. Open a finished example to see how editing works; it costs nothing.</p>
            <Button onClick={() => void sample()} disabled={Boolean(busy)}>
              {busy === "sample" ? <Spinner /> : null} Open an example
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}

const STATUS = { working: "In progress", rendered: "Video ready", draft: "Draft" };
const when = (at: string | null) => (at ? `Changed ${new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}` : "");
export function VideoCard({ video, children }: { video: StudioListItem; children?: ReactNode }) {
  const [poster, setPoster] = useState("");
  useEffect(() => {
    let gone = false;
    if (video.poster) signed(video.poster).then((url) => !gone && setPoster(url), () => undefined);
    return () => {
      gone = true;
    };
  }, [video.poster]);
  return (
    <li>
      <Link href={`/studio/${video.id}`} className="group block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]">
        {/* A signed link to a private file, so the image optimizer cannot fetch it. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={poster || `/looks/${video.theme ?? "night"}.jpg`} alt="" className={`aspect-video w-full rounded-xl border border-[var(--line)] object-cover transition group-hover:border-[var(--accent)] ${poster ? "" : "opacity-55"}`} />
        <span className="mt-2 line-clamp-2 text-[15px] font-semibold leading-snug text-[var(--ink)]">{video.title}</span>
        <span className="text-[13px] text-[var(--ink-muted)]">{video.status === "draft" && !video.scenes ? "Not written yet" : ON_DEVICE && video.status === "draft" ? when(video.updated_at) : STATUS[video.status]}</span>
      </Link>
      {children}
    </li>
  );
}

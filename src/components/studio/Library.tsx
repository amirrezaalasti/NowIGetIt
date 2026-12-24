"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { studio, type StudioListItem } from "@/lib/studio";
import { VideoCard } from "./Home";
import { Button, Icon, Note, Spinner } from "./ui";

type Lesson = { id: string; at: number; kind: string; title: string };
const KIND: Record<string, string> = { podcast: "Podcast", quiz: "Quiz", interactive: "Lab" };

export function save(file: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

/** The library on the public site: everything is in this browser, so copies are the way to keep and move things. */
export function DeviceLibrary() {
  const router = useRouter();
  const [videos, setVideos] = useState<StudioListItem[] | null>(null);
  const [lessons, setLessons] = useState<Lesson[]>([]);
  const [busy, setBusy] = useState("");
  const [sure, setSure] = useState("");
  const [error, setError] = useState("");
  const picker = useRef<HTMLInputElement>(null);

  const load = useCallback(
    () =>
      Promise.all([studio.list(), import("@/lib/learn-device").then((l) => l.learnItems())]).then(
        ([v, l]) => (setVideos(v), setLessons(l)),
        (e: Error) => (setVideos([]), setError(e.message)),
      ),
    [],
  );
  useEffect(() => void load(), [load]);

  async function run(what: string, work: () => Promise<unknown>) {
    setBusy(what);
    setError("");
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy("");
  }
  const copy = (id: string) => run(`copy ${id}`, async () => {
    const { name, file } = await (await import("@/lib/studio-device")).copyOf(id);
    save(file, name);
  });
  /** Deleting cannot be undone, so the button asks once more in place. */
  const remove = (id: string, work: () => Promise<unknown>) => {
    if (sure !== id) return setSure(id);
    setSure("");
    void run(`delete ${id}`, async () => (await work(), await load()));
  };
  const open = (file: File) => run("open", async () => {
    const video = await file.text().then(JSON.parse).catch(() => null);
    // A saved copy, or a bare video document.
    if (!video?.nowigetit && !Array.isArray(video?.scenes)) throw new Error(`${file.name} is not a video saved from here.`);
    router.push(`/studio/${(await studio.open(video)).id}`);
  });

  return (
    <div className="mx-auto w-full max-w-6xl px-4 pb-24 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="font-[family-name:var(--font-display)] text-4xl font-semibold tracking-[-0.03em] text-[var(--ink)]">Library</h1>
        <Button onClick={() => picker.current?.click()} disabled={Boolean(busy)}>
          {busy === "open" ? <Spinner /> : null} Open a saved copy
        </Button>
        <input
          ref={picker}
          type="file"
          accept=".json,application/json"
          className="sr-only"
          tabIndex={-1}
          aria-label="Open a saved copy"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void open(file);
          }}
        />
      </div>
      <p className="mt-3 max-w-2xl leading-relaxed text-[var(--ink-muted)]">Everything you make stays in this browser, on this device. Nobody else can see it, and we have no copy. Clearing your browser data deletes it, so save a copy of what matters.</p>
      {error ? (
        <div className="mt-5">
          <Note tone="bad">{error}</Note>
        </div>
      ) : null}

      {videos === null ? (
        <div className="mt-8 h-40 animate-pulse rounded-2xl bg-[var(--surface)] motion-reduce:animate-none" />
      ) : videos.length ? (
        <ul className="mt-8 grid grid-cols-2 gap-x-4 gap-y-7 lg:grid-cols-4">
          {videos.map((v) => (
            <VideoCard key={v.id} video={v}>
              <div className="mt-1.5 flex flex-wrap items-center gap-1">
                <Button small look="quiet" className="!px-2" disabled={Boolean(busy)} onClick={() => void copy(v.id)} aria-label={`Save a copy of ${v.title}`}>
                  {busy === `copy ${v.id}` ? <Spinner /> : null} Save a copy
                </Button>
                <Button small look="quiet" className={`!px-2 ${sure === v.id ? "!text-[var(--danger-ink)]" : ""}`} disabled={Boolean(busy)} onBlur={() => setSure("")} onClick={() => remove(v.id, async () => (await import("@/lib/studio-device")).remove(v.id))} aria-label={sure === v.id ? `Really delete ${v.title}` : `Delete ${v.title}`}>
                  {sure === v.id ? "Delete for good?" : <Icon name="bin" />}
                </Button>
              </div>
            </VideoCard>
          ))}
        </ul>
      ) : (
        <div className="mt-8 rounded-2xl border border-dashed border-[var(--line)] px-5 py-8 text-[var(--ink-muted)]">
          No videos on this device yet.{" "}
          <Link href="/" className="text-[var(--accent)] underline underline-offset-4">
            Make one
          </Link>
          , or open a copy you saved.
        </div>
      )}

      {lessons.length ? (
        <section className="mt-14">
          <h2 className="font-[family-name:var(--font-display)] text-2xl font-semibold tracking-[-0.02em] text-[var(--ink)]">Podcasts, quizzes and labs</h2>
          <ul className="mt-4 divide-y divide-[var(--line)] border-y border-[var(--line)]">
            {lessons.map((l) => (
              <li key={l.id} className="flex items-center gap-4 py-3">
                <span className="w-16 shrink-0 text-[13px] text-[var(--ink-muted)]">{KIND[l.kind] ?? "Lesson"}</span>
                <Link href={`/learn?id=${encodeURIComponent(l.id)}`} className="min-w-0 flex-1 truncate text-[var(--ink)] underline-offset-4 hover:underline">
                  {l.title}
                </Link>
                <Button small look="quiet" className={sure === l.id ? "!text-[var(--danger-ink)]" : ""} onBlur={() => setSure("")} onClick={() => remove(l.id, async () => (await import("@/lib/learn-device")).dropLearnItem(l.id))} aria-label={sure === l.id ? `Really delete ${l.title}` : `Delete ${l.title}`}>
                  {sure === l.id ? "Delete for good?" : <Icon name="bin" />}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

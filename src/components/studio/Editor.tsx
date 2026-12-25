"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BrandMark } from "@/components/BrandLogo";
import { makeOnDevice } from "@/lib/studio-export";
import { ON_DEVICE } from "@/lib/where";
import { studio, clock, pictureOf, StudioError, type Resolution, type StudioOptions, type StudioVideo } from "@/lib/studio";
import type { EditOp } from "@/studio/edit";
import type { Issue } from "@/studio/validate";
import { Export, VoiceSelect, type Here } from "./Export";
import { Ask, Facts, Look, Problems } from "./Panels";
import { pictureOps, SceneWords } from "./SceneWords";
import { FitCheck, Stage, type Fit, type StageHandle } from "./Stage";
import { Button, Icon, Note, Spinner } from "./ui";

type Tab = "ask" | "look" | "facts" | "problems";

export function Editor({ id }: { id: string }) {
  const router = useRouter();
  const { status } = useSession();
  const [video, setVideo] = useState<StudioVideo | null>(null);
  const [options, setOptions] = useState<StudioOptions | null>(null);
  const [error, setError] = useState("");
  const [missing, setMissing] = useState(false);
  const [saving, setSaving] = useState(0);
  const [now, setNow] = useState(0);
  const [picked, setPicked] = useState("");
  const [tab, setTab] = useState<Tab>("ask");
  const [exporting, setExporting] = useState(false);
  const [here, setHere] = useState<Here & { of?: string }>({});
  const making = useRef<AbortController | null>(null);
  const [seed, setSeed] = useState({ text: "", n: 0 });
  const [fit, setFit] = useState<Fit[]>([]);
  const stage = useRef<StageHandle>(null);
  const latest = useRef<StudioVideo | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const take = useCallback((v: StudioVideo) => {
    // A slow answer must not replace a newer one.
    if (latest.current && v.rev < latest.current.rev) return;
    latest.current = v;
    setVideo(v);
  }, []);
  const fail = useCallback((e: unknown) => {
    if (e instanceof StudioError && e.status === 404) setMissing(true);
    setError((e as Error).message);
  }, []);
  const refresh = useCallback(() => studio.get(id).then(take, fail), [id, take, fail]);

  useEffect(() => {
    if (status === "unauthenticated" && !ON_DEVICE) router.replace(`/login?callbackUrl=${encodeURIComponent(`/studio/${id}`)}`);
    if (status === "loading" || (status === "unauthenticated" && !ON_DEVICE)) return;
    void refresh();
    studio.options().then(setOptions, fail);
    // It may have been changed from a chat app meanwhile.
    const back = () => document.visibilityState === "visible" && void refresh();
    document.addEventListener("visibilitychange", back);
    addEventListener("focus", back);
    return () => {
      document.removeEventListener("visibilitychange", back);
      removeEventListener("focus", back);
    };
  }, [status, id, router, refresh, fail]);

  const working = Boolean(video?.work);
  useEffect(() => {
    if (!working) return;
    const every = setInterval(() => void refresh(), 1200);
    return () => clearInterval(every);
  }, [working, refresh]);

  useEffect(() => () => making.current?.abort(), []);
  const busyHere = Boolean(here.making);
  const wouldLose = busyHere || (ON_DEVICE && working);
  useEffect(() => {
    if (!wouldLose) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", ask);
    return () => removeEventListener("beforeunload", ask);
  }, [wouldLose]);

  /** One request at a time, each against the newest revision. */
  const run = useCallback(
    (work: (v: StudioVideo) => Promise<StudioVideo | unknown>) => {
      setSaving((n) => n + 1);
      setError("");
      const next = queue.current.then(async () => {
        try {
          const made = await work(latest.current!);
          if (made && typeof made === "object" && "rev" in made) take(made as StudioVideo);
          return true;
        } catch (e) {
          fail(e);
          await refresh();
          return false;
        } finally {
          setSaving((n) => n - 1);
        }
      });
      queue.current = next;
      return next;
    },
    [take, fail, refresh],
  );
  const edit = useCallback((ops: EditOp[]) => void run((v) => studio.edit(id, ops, v.rev)), [run, id]);
  const change = useCallback((text: string, scene?: string) => (setTab("ask"), void run(() => studio.change(id, text, scene))), [run, id]);
  const ask = useCallback((text: string) => {
    setTab("ask");
    setSeed((s) => ({ text, n: s.n + 1 }));
  }, []);

  const spec = video?.spec ?? null;
  const times = video?.report?.timeline?.scenes;
  const playingScene = times?.findLast((s) => now >= s.start - 0.001)?.id;
  const scene = spec?.scenes.find((s) => s.id === (picked || playingScene)) ?? spec?.scenes.find((s) => s.id === playingScene) ?? spec?.scenes[0];
  const index = scene && spec ? spec.scenes.indexOf(scene) : 0;
  const time = times?.find((s) => s.id === scene?.id);

  const go = useCallback(
    (sceneId: string) => {
      const at = times?.find((s) => s.id === sceneId);
      setPicked(sceneId);
      // The finished picture of a scene says more than its empty first frame.
      if (at) stage.current?.seek(at.start + Math.max(0, at.duration - 0.35), at.start);
    },
    [times],
  );
  const onTime = useCallback((t: number, playing: boolean) => {
    setNow(t);
    if (playing) setPicked("");
  }, []);

  const issues = useMemo<Issue[]>(() => [...(video?.report?.issues ?? []).filter((i) => i.code !== "unconfirmed_claim"), ...fit.map((f) => ({ level: "warning", code: "fit", ...f }) as Issue)], [video?.report?.issues, fit]);
  const bad = useMemo(() => new Map(spec?.scenes.map((s) => [s.id, issues.filter((i) => i.scene === s.id).reduce((n, i) => Math.max(n, i.level === "error" ? 2 : 1), 0)]) ?? []), [spec, issues]);
  const recorded = useMemo(() => new Set(Object.keys(video?.voice.lines ?? {})), [video?.voice.lines]);

  if (missing)
    return (
      <div className="mx-auto flex max-w-md flex-1 flex-col items-center justify-center gap-4 px-6 py-24 text-center">
        <h1 className="font-[family-name:var(--font-display)] text-3xl font-semibold">This video is not here</h1>
        <p className="text-[var(--ink-muted)]">
          {ON_DEVICE ? "Videos are kept in the browser they were made in, not on our server. If you made it on another device, save a copy there and open that file here. A link from a chat app works for a week." : "It was deleted, or it belongs to another account."}
        </p>
        <Link href="/library" className="text-[var(--accent)] underline underline-offset-4">
          Go to your library
        </Link>
      </div>
    );
  if (!video)
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 py-24 text-[var(--ink-muted)]" role="status">
        {error ? (
          <>
            <Note tone="bad">{error}</Note>
            <Button onClick={() => (setError(""), void refresh())}>Try again</Button>
          </>
        ) : (
          <Spinner />
        )}
        <span className="sr-only">Opening the video</span>
      </div>
    );

  const kind = video.work?.kind;
  const locked = kind === "write" || kind === "change";
  const canWrite = options?.can_write !== false;
  const unsure = video.report?.claims.filter((c) => c.status !== "verified").length ?? 0;
  const tabs: Array<{ id: Tab; label: string; count?: number; loud?: boolean }> = [
    { id: "ask", label: "Ask" },
    { id: "look", label: "Look" },
    { id: "facts", label: "Facts", count: unsure },
    { id: "problems", label: "Problems", count: issues.length, loud: issues.some((i) => i.level === "error") },
  ];
  const move = (by: -1 | 1) => scene && spec && edit([{ op: "move_scene", scene: scene.id, before: (by < 0 ? spec.scenes[index - 1] : spec.scenes[index + 2])?.id ?? null }]);

  async function make(resolution: Resolution, voice: string) {
    if (voice !== video!.voice.name) if (!(await run((v) => studio.edit(id, [{ op: "set_meta", meta: { voice } }], v.rev)))) return;
    if (!latest.current!.on_device) return void (await run(() => studio.render(id, resolution, Boolean(voice))));
    const { needed, recorded } = latest.current!.voice;
    if (voice && recorded < needed) {
      if (!(await run(() => studio.voice(id, voice)))) return;
      while (latest.current!.work) await new Promise((r) => setTimeout(r, 300));
      if (latest.current!.voice.recorded < latest.current!.voice.needed) return;
    }
    const now = latest.current!;
    const stop = new AbortController();
    making.current = stop;
    const since = Date.now();
    setHere({ making: { done: 0, total: 1, since } });
    try {
      const file = await makeOnDevice(now, { resolution, withVoice: Boolean(voice), signal: stop.signal, onProgress: (done, total) => setHere({ making: { done, total, since } }) });
      setHere({ file, resolution, of: pictureOf(now) });
      if (ON_DEVICE) void import("@/lib/studio-device").then((d) => d.setPoster(id, file.poster)).catch(() => undefined);
    } catch (e) {
      setHere(stop.signal.aborted ? {} : { error: (e as Error).message });
    }
  }
  function halt() {
    if (making.current && here.making) return making.current.abort();
    void run(() => studio.stop(id).then(() => studio.get(id)));
  }

  return (
    <div className="mx-auto flex w-full max-w-[110rem] flex-1 flex-col lg:h-[calc(100dvh-4.1rem)] lg:min-h-[38rem] lg:flex-none">
      <div className="flex items-center gap-3 border-b border-[var(--line)] px-4 py-2.5 sm:px-6">
        <TitleField key={spec?.title ?? video.title} title={spec?.title ?? video.title} disabled={!spec || locked} onSave={(title) => edit([{ op: "set_meta", meta: { title } }])} />
        <span className="hidden text-[13px] text-[var(--ink-muted)] sm:inline" role="status">
          {saving ? "Saving" : spec ? "Saved" : ""}
        </span>
        <Button look="quiet" small disabled={!video.can_undo || locked} onClick={() => void run(() => studio.undo(id))}>
          <Icon name="undo" /> Undo
        </Button>
        <Button look="main" disabled={!spec || locked} onClick={() => setExporting(true)}>
          {kind === "render" || kind === "voice" || busyHere ? <Spinner /> : null} Export
        </Button>
      </div>
      {error ? (
        <div className="px-4 pt-3 sm:px-6">
          <Note tone="bad">
            <span className="flex items-start justify-between gap-3">
              {error}
              <button type="button" aria-label="Dismiss" onClick={() => setError("")}>
                <Icon name="close" />
              </button>
            </span>
          </Note>
        </div>
      ) : null}

      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] content-start lg:content-stretch lg:grid-cols-[14rem_minmax(0,1fr)_22rem] xl:grid-cols-[15rem_minmax(0,1fr)_25rem]">
        <nav aria-label="Scenes" className="order-2 border-[var(--line)] lg:order-1 lg:overflow-y-auto lg:border-r lg:p-3">
          <ol className="flex gap-1.5 overflow-x-auto px-4 py-2 [scrollbar-width:none] lg:flex-col lg:gap-0.5 lg:overflow-visible lg:p-0">
            {spec?.scenes.map((s, i) => {
              const on = s.id === scene?.id;
              const mark = bad.get(s.id);
              return (
                <li key={s.id} className="w-40 shrink-0 lg:w-auto">
                  <button
                    type="button"
                    onClick={() => go(s.id)}
                    aria-current={on ? "true" : undefined}
                    className={`flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm leading-snug transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${on ? "bg-[var(--bg-lift)] text-[var(--ink)]" : "text-[var(--ink-muted)] hover:bg-[var(--surface)] hover:text-[var(--ink)]"}`}
                  >
                    <span className="w-4 shrink-0 text-right tabular-nums opacity-70">{i + 1}</span>
                    <span className="line-clamp-2 min-w-0 flex-1">{s.title || s.beats[0].say || "Untitled"}</span>
                    {mark ? <span title={mark > 1 ? "Must be fixed" : "Could be better"} className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${mark > 1 ? "bg-[var(--danger-ink)]" : "bg-[var(--accent-hot)]"}`} /> : null}
                    <span className="shrink-0 text-xs leading-5 tabular-nums opacity-70">{times?.[i] ? clock(times[i].duration) : ""}</span>
                  </button>
                </li>
              );
            })}
          </ol>
          {spec && scene ? (
            <div className="flex items-center gap-1 px-4 pb-2 lg:mt-2 lg:border-t lg:border-[var(--line)] lg:px-0 lg:pt-2">
              <Button small look="quiet" disabled={locked || !canWrite} onClick={() => ask("Add a scene that ")}>
                Add scene
              </Button>
              <span className="flex-1" />
              <Button small look="quiet" className="!px-2" aria-label="Move scene earlier" disabled={locked || index === 0} onClick={() => move(-1)}>
                <Icon name="up" />
              </Button>
              <Button small look="quiet" className="!px-2" aria-label="Move scene later" disabled={locked || index === spec.scenes.length - 1} onClick={() => move(1)}>
                <Icon name="down" />
              </Button>
              <Button
                small
                look="quiet"
                className="!px-2"
                aria-label="Remove scene"
                disabled={locked || spec.scenes.length === 1}
                onClick={() => {
                  setPicked("");
                  edit([{ op: "remove_scene", scene: scene.id }]);
                }}
              >
                <Icon name="bin" />
              </Button>
            </div>
          ) : null}
        </nav>

        <div className="order-1 min-w-0 lg:order-2 lg:overflow-y-auto">
          {spec && scene ? (
            <>
              <div className="z-10 bg-[var(--bg-deep)] px-4 pb-2 pt-4 sm:px-6 lg:[@media(min-height:760px)]:sticky lg:[@media(min-height:760px)]:top-0 lg:[@media(min-height:760px)]:border-b lg:[@media(min-height:760px)]:border-[var(--line)]">
                <Stage ref={stage} spec={spec} video={video} onTime={onTime} />
                <VoiceLine video={video} options={options} locked={working} onRecord={(voice) => void run(() => studio.voice(id, voice))} />
              </div>
              <div className="hidden px-6 pb-16 pt-6 lg:block">
                <SceneWords key={scene.id} {...{ scene, time, now, locked, recorded }} onEdit={edit} onSeek={(t) => stage.current?.seek(t)} onAsk={ask} onPicture={addPicture} />
              </div>
              <FitCheck spec={spec} pictures={video.pictures} onFit={setFit} />
            </>
          ) : (
            <Writing video={video} />
          )}
        </div>

        {spec && scene ? (
          <details className="order-4 border-t border-[var(--line)] px-4 py-3 sm:px-6 lg:hidden">
            <summary className="cursor-pointer py-1 font-semibold">Edit this scene by hand</summary>
            <div className="pt-4">
              <SceneWords key={scene.id} {...{ scene, time, now, locked, recorded }} onEdit={edit} onSeek={(t) => stage.current?.seek(t)} onAsk={ask} onPicture={addPicture} />
            </div>
          </details>
        ) : null}

        <aside className="order-3 flex min-h-0 flex-col border-t border-[var(--line)] bg-[var(--bg-mid)]/60 lg:border-l lg:border-t-0">
          <div role="tablist" aria-label="Tools" className="flex border-b border-[var(--line)] px-2">
            {tabs.map((x) => (
              <button
                key={x.id}
                type="button"
                role="tab"
                id={`tab-${x.id}`}
                aria-selected={tab === x.id}
                aria-controls="studio-panel"
                disabled={!spec && x.id !== "ask"}
                onClick={() => setTab(x.id)}
                className={`flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)] disabled:opacity-40 ${tab === x.id ? "border-[var(--accent)] text-[var(--ink)]" : "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]"}`}
              >
                {x.label}
                {x.count ? <span className={`rounded-full px-1.5 text-xs leading-5 tabular-nums ${x.loud ? "bg-[var(--danger-bg)] text-[var(--danger-ink)]" : "bg-[var(--surface-strong)]"}`}>{x.count}</span> : null}
              </button>
            ))}
          </div>
          <div role="tabpanel" id="studio-panel" aria-labelledby={`tab-${tab}`} className="flex min-h-0 flex-1 flex-col">
            {tab === "ask" || !spec ? (
              <Ask {...{ video, options, scene, locked, seed }} onChange={change} onRetry={() => void run(() => studio.retry(id))} />
            ) : tab === "look" ? (
              <Look {...{ spec, locked, canWrite }} onEdit={edit} onChange={(text) => change(text)} />
            ) : tab === "facts" ? (
              <Facts {...{ video, locked }} onEdit={edit} onScene={go} onAsk={ask} />
            ) : (
              <Problems {...{ issues, locked, canWrite }} scenes={spec.scenes} onScene={go} onFix={(where, list) => change(`Fix this, and change nothing else:\n${list.map((i) => `- ${i.block ? `${i.block}: ` : ""}${i.message}`).join("\n")}`, where)} />
            )}
          </div>
        </aside>
      </div>

      <Export
        {...{ video, options }}
        here={{ ...here, fresh: Boolean(here.of) && here.of === pictureOf(video) }}
        open={exporting}
        onClose={() => setExporting(false)}
        onMake={(resolution, voice) => void make(resolution, voice)}
        onStop={halt}
        onProblems={() => (setExporting(false), setTab("problems"))}
        onFacts={() => (setExporting(false), setTab("facts"))}
      />
    </div>
  );

  async function addPicture(file: File) {
    await run(async () => {
      const { added, ...next } = await studio.addPicture(id, file);
      take(next);
      const into = next.spec?.scenes.find((s) => s.id === scene?.id);
      return into ? studio.edit(id, pictureOps(into, added, file.name.replace(/\.\w+$/, "").replace(/[-_]+/g, " ")), next.rev) : next;
    });
  }
}

function TitleField({ title, disabled, onSave }: { title: string; disabled: boolean; onSave: (title: string) => void }) {
  const [draft, setDraft] = useState(title);
  return (
    <input
      aria-label="Video title"
      value={draft}
      maxLength={120}
      disabled={disabled}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      onBlur={() => (draft.trim() ? draft !== title && onSave(draft.trim()) : setDraft(title))}
      className="min-w-0 flex-1 truncate rounded-md bg-transparent px-1.5 py-1 font-[family-name:var(--font-display)] text-lg font-semibold tracking-[-0.01em] outline-none enabled:hover:bg-[var(--surface)] focus:bg-[var(--surface)]"
    />
  );
}

/** The preview has a voice only once one is recorded; recording is the step that costs money. */
function VoiceLine({ video, options, locked, onRecord }: { video: StudioVideo; options: StudioOptions | null; locked: boolean; onRecord: (voice: string) => void }) {
  const [voice, setVoice] = useState("");
  const { needed, recorded, name, missing_characters } = video.voice;
  if (!needed || !options) return null;
  if (options.signed_out)
    return (
      <p className="mt-2 text-[13px] text-[var(--ink-muted)]">
        Silent for now. <Link href={`/login?callbackUrl=${encodeURIComponent(`/studio/${video.id}`)}`} className="text-[var(--accent)] underline underline-offset-4">Sign in</Link> to add a voice.
      </p>
    );
  if (!options.can_speak) return null;
  const chosen = voice || name || options.default_voice;
  const busy = video.work?.kind === "voice";
  const done = recorded === needed && chosen === name;
  return (
    <div className="mt-2 flex min-h-9 flex-wrap items-center gap-2 text-[13px] text-[var(--ink-muted)]">
      {busy ? (
        <>
          <Spinner /> {video.work!.message}
        </>
      ) : (
        <>
          <span>{done ? "Voice" : recorded && chosen === name ? `${needed - recorded} of ${needed} lines have no voice yet` : "Silent for now"}</span>
          <VoiceSelect options={options} value={chosen} disabled={locked} onChange={setVoice} />
          {done ? null : (
            <Button small disabled={locked} title={missing_characters ? `${missing_characters} characters` : undefined} onClick={() => onRecord(chosen)}>
              Record voice
            </Button>
          )}
        </>
      )}
    </div>
  );
}

function Writing({ video }: { video: StudioVideo }) {
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-5 px-6 py-16 text-center">
      {video.work ? (
        <>
          <BrandMark size={128} animated mood="puzzled" />
          <p className="font-[family-name:var(--font-display)] text-2xl font-semibold" aria-live="polite">
            {video.work.message}
          </p>
          <p className="max-w-md leading-relaxed text-[var(--ink-muted)]">{video.prompt}</p>
          <p className="text-[13px] text-[var(--ink-muted)]">{ON_DEVICE ? "Usually about a minute. Keep this page open until the draft is here." : "You can leave this page. The draft will be in your library."}</p>
        </>
      ) : (
        <>
          <p className="font-[family-name:var(--font-display)] text-2xl font-semibold">There is no draft yet</p>
          <div className="max-w-md">{video.error ? <Note tone="bad">{video.error}</Note> : <p className="text-[var(--ink-muted)]">{video.prompt}</p>}</div>
        </>
      )}
    </div>
  );
}

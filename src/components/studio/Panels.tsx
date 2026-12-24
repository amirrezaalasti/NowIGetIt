"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { StudioOptions, StudioVideo } from "@/lib/studio";
import { SegmentedControl } from "@/components/SegmentedControl";
import type { EditOp } from "@/studio/edit";
import type { Scene, VideoSpec } from "@/studio/spec";
import { THEME_INFO } from "@/studio/themes";
import type { Issue } from "@/studio/validate";
import { LookPicker } from "./LookPicker";
import { Button, FIELD, Icon, Label, Note, Spinner } from "./ui";

const QUICK = ["Make this simpler", "Give an everyday example", "Show it instead of saying it", "Go one step deeper", "Make it shorter"];

export function Ask({ video, options, scene, locked, seed, onChange, onRetry }: { video: StudioVideo; options: StudioOptions | null; scene?: Scene; locked: boolean; seed: { text: string; n: number }; onChange: (text: string, scene?: string) => void; onRetry: () => void }) {
  const [text, setText] = useState("");
  const [whole, setWhole] = useState(false);
  const [seen, setSeen] = useState(0);
  const box = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  if (seed.n !== seen) {
    setSeen(seed.n);
    setText(seed.text);
    setWhole(false);
  }
  useEffect(() => {
    if (seed.n) box.current?.focus();
  }, [seed.n]);
  const writing = video.work?.kind === "write" || video.work?.kind === "change";
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [video.chat.length, writing]);
  const off = locked || options?.can_write === false;
  const send = (what: string) => {
    if (!what.trim() || off) return;
    onChange(what.trim(), whole ? undefined : scene?.id);
    setText("");
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={log} className="flex min-h-32 flex-1 flex-col gap-2.5 overflow-y-auto p-4" aria-live="polite">
        {video.chat.map((line, i) => (
          <p key={i} className={`max-w-[92%] whitespace-pre-wrap rounded-2xl px-3.5 py-2 text-sm leading-relaxed ${line.role === "user" ? "self-end bg-[var(--bg-lift)] text-[var(--ink)]" : "self-start bg-[var(--surface)] text-[var(--ink)]"}`}>
            {line.text}
          </p>
        ))}
        {!video.chat.length ? <p className="text-sm leading-relaxed text-[var(--ink-muted)]">Say what you want different, in your own words. Only what you ask about changes, and you can undo it.</p> : null}
        {writing ? (
          <p className="flex items-center gap-2 self-start px-1 text-sm text-[var(--ink-muted)]">
            <Spinner /> {video.work!.message}
          </p>
        ) : null}
        {!video.spec && video.error && !writing ? (
          <Button className="self-start" onClick={onRetry} disabled={off}>
            Try again
          </Button>
        ) : null}
      </div>
      {options?.can_write === false ? (
        <div className="border-t border-[var(--line)] p-4">
          <Note>
            To ask for changes here, <Link href={options.signed_out ? `/login?callbackUrl=${encodeURIComponent(`/studio/${video.id}`)}` : "/settings"} className="text-[var(--accent)] underline underline-offset-4">{options.signed_out ? "sign in" : "add a key"}</Link>. You can still edit everything by hand, or use <Link href="/connect" className="text-[var(--accent)] underline underline-offset-4">your own chat app</Link>.
          </Note>
        </div>
      ) : video.spec ? (
        <form
          className="flex flex-col gap-2.5 border-t border-[var(--line)] p-4"
          onSubmit={(e) => {
            e.preventDefault();
            send(text);
          }}
        >
          <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-0.5 [scrollbar-width:none]">
            {QUICK.map((q) => (
              <Button key={q} small disabled={off} onClick={() => send(q)}>
                {q}
              </Button>
            ))}
          </div>
          <textarea
            ref={box}
            rows={3}
            value={text}
            disabled={off}
            maxLength={4000}
            aria-label="What to change"
            placeholder={whole ? "Change something in the whole video" : `Change something in “${scene?.title || "this scene"}”`}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              send(text);
            }}
            className={`${FIELD} resize-none leading-relaxed`}
          />
          <div className="flex items-center justify-between gap-2">
            <SegmentedControl value={whole ? "all" : "one"} options={[{ id: "one", label: "This scene" }, { id: "all", label: "Whole video" }]} onChange={(v) => setWhole(v === "all")} />
            <Button type="submit" look="main" disabled={off || !text.trim()}>
              Change it
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}

const LEVELS = [
  { id: "everyone", label: "Anyone" },
  { id: "student", label: "Student" },
  { id: "expert", label: "Expert" },
] as const;
const REWRITE = {
  everyone: "Rewrite the whole video for someone with no background: short sentences, everyday words, one familiar comparison, and hard words in terms.",
  student: "Rewrite the whole video for a student who knows the basics: use the proper names and include one worked example.",
  expert: "Rewrite the whole video for an expert: precise, brief, with notation and assumptions stated.",
};

export function Look({ spec, locked, canWrite, onEdit, onChange }: { spec: VideoSpec; locked: boolean; canWrite: boolean; onEdit: (ops: EditOp[]) => void; onChange: (text: string) => void }) {
  const meta = (m: Record<string, unknown>) => onEdit([{ op: "set_meta", meta: m }]);
  const brand = spec.colors?.accent;
  return (
    <div className="flex flex-col gap-6 overflow-y-auto p-4">
      <LookPicker value={spec.theme} disabled={locked} columns="grid-cols-2 sm:grid-cols-3 lg:grid-cols-2" onChange={(theme) => theme && meta({ theme })} />
      <div className="flex flex-col gap-2">
        <Label>Your colour</Label>
        <div className="flex items-center gap-3">
          <input key={brand ?? spec.theme} type="color" aria-label="Main colour" disabled={locked} defaultValue={brand ?? THEME_INFO[spec.theme].colors.accent} onBlur={(e) => e.target.value !== (brand ?? THEME_INFO[spec.theme].colors.accent) && meta({ colors: { ...spec.colors, accent: e.target.value } })} className="h-9 w-14 cursor-pointer rounded-lg border border-[var(--line)] bg-transparent p-1" />
          {brand ? (
            <Button small look="quiet" disabled={locked} onClick={() => meta({ colors: null })}>
              Use the look&apos;s own
            </Button>
          ) : (
            <span className="text-[13px] text-[var(--ink-muted)]">Replaces the main colour of the look.</span>
          )}
        </div>
      </div>
      <SegmentedControl label="Shape" value={spec.aspect} disabled={locked} options={[{ id: "16:9", label: "Wide" }, { id: "9:16", label: "Tall" }, { id: "1:1", label: "Square" }]} onChange={(aspect) => meta({ aspect })} />
      <label className="flex items-center gap-2.5 text-sm">
        <input type="checkbox" checked={spec.captions} disabled={locked} onChange={(e) => meta({ captions: e.target.checked })} className="h-4 w-4 accent-[var(--accent)]" />
        Show what is said as captions
      </label>
      <div className="flex flex-col gap-2">
        <SegmentedControl label="Written for" value={spec.level} disabled={locked || !canWrite} options={[...LEVELS]} onChange={(level) => level !== spec.level && onChange(REWRITE[level])} />
        <p className="text-[13px] leading-snug text-[var(--ink-muted)]">Choosing another rewrites the words. You can undo it.</p>
      </div>
    </div>
  );
}

export function Facts({ video, locked, onEdit, onScene, onAsk }: { video: StudioVideo; locked: boolean; onEdit: (ops: EditOp[]) => void; onScene: (id: string) => void; onAsk: (text: string) => void }) {
  const claims = video.report?.claims ?? [];
  const titles = new Map(video.spec?.scenes.map((s) => [s.id, s]) ?? []);
  const ask = claims.filter((c) => c.status === "unconfirmed");
  const wrong = claims.filter((c) => c.status === "failed");
  const good = claims.filter((c) => c.status === "verified");
  const how = (c: (typeof claims)[number]) => {
    const claim = titles.get(c.scene)?.claims.find((x) => x.id === c.id);
    if (claim?.kind === "source") return `Found in ${video.spec?.sources.find((s) => s.id === claim.source)?.title ?? "your file"}: “${claim.quote}”`;
    return claim?.kind === "math" ? "Checked by calculation" : "You confirmed this";
  };
  const place = (scene: string) => (
    <button type="button" onClick={() => onScene(scene)} className="text-[13px] text-[var(--ink-muted)] underline-offset-4 hover:text-[var(--ink)] hover:underline">
      {titles.get(scene)?.title || scene}
    </button>
  );
  const remove = (c: (typeof claims)[number]) => onEdit([{ op: "remove_claim", scene: c.scene, claim: c.id }]);
  return (
    <div className="flex flex-col gap-6 overflow-y-auto p-4">
      <p className="text-sm leading-relaxed text-[var(--ink-muted)]">These are the statements the video relies on. Sums and quotes are checked for you. The rest need a person who knows.</p>
      {wrong.length ? (
        <section className="flex flex-col gap-2">
          <Label>Wrong</Label>
          {wrong.map((c) => (
            <Note key={`${c.scene}/${c.id}`} tone="bad">
              <p>{c.text}</p>
              <p className="mt-1 opacity-80">{c.detail}</p>
              <div className="mt-2 flex items-center gap-3">
                <Button small disabled={locked} onClick={() => onAsk(`This statement is wrong, please correct it and everything that depends on it: "${c.text}" (${c.detail})`)}>
                  Fix this
                </Button>
                {place(c.scene)}
              </div>
            </Note>
          ))}
        </section>
      ) : null}
      {ask.length ? (
        <section className="flex flex-col gap-2">
          <Label>Is this right?</Label>
          {ask.map((c) => (
            <div key={`${c.scene}/${c.id}`} className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3.5">
              <p className="text-sm leading-relaxed text-[var(--ink)]">{c.text}</p>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <Button small disabled={locked} onClick={() => onEdit([{ op: "confirm_claim", scene: c.scene, claim: c.id, confirmed: true }])}>
                  <Icon name="check" /> Yes
                </Button>
                <Button small look="quiet" disabled={locked} onClick={() => onAsk(`This is not right: "${c.text}" The correct version is: `)}>
                  No, correct it
                </Button>
                <span className="ml-auto">{place(c.scene)}</span>
              </div>
            </div>
          ))}
        </section>
      ) : null}
      {good.length ? (
        <section className="flex flex-col gap-2">
          <Label>Checked</Label>
          <ul className="flex flex-col gap-3">
            {good.map((c) => (
              <li key={`${c.scene}/${c.id}`} className="flex gap-2 text-sm">
                <Icon name="check" className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" />
                <div className="min-w-0">
                  <p className="leading-snug text-[var(--ink)]">{c.text}</p>
                  <p className="mt-0.5 text-[13px] leading-snug text-[var(--ink-muted)]">{how(c)}</p>
                </div>
                <Button small look="quiet" className="ml-auto" disabled={locked} aria-label={`Remove: ${c.text}`} onClick={() => remove(c)}>
                  <Icon name="close" className="h-3.5 w-3.5" />
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {!claims.length ? <p className="text-sm text-[var(--ink-muted)]">No statements to check yet.</p> : null}
    </div>
  );
}

export function Problems({ issues, scenes, locked, canWrite, onScene, onFix }: { issues: Issue[]; scenes: Scene[]; locked: boolean; canWrite: boolean; onScene: (id: string) => void; onFix: (scene: string | undefined, issues: Issue[]) => void }) {
  const groups = [...new Set(issues.map((i) => i.scene))].map((scene) => ({ scene, title: scenes.find((s) => s.id === scene)?.title || scene || "Whole video", list: issues.filter((i) => i.scene === scene) }));
  if (!groups.length) return <p className="p-4 text-sm text-[var(--ink-muted)]">Nothing to fix.</p>;
  return (
    <div className="flex flex-col gap-4 overflow-y-auto p-4">
      {groups.map(({ scene, title, list }) => (
        <section key={scene ?? "all"} className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-3.5">
          <button type="button" disabled={!scene} onClick={() => scene && onScene(scene)} className="text-sm font-semibold text-[var(--ink)] underline-offset-4 enabled:hover:underline">
            {title}
          </button>
          <ul className="mt-1.5 flex flex-col gap-1.5">
            {list.map((i, n) => (
              <li key={n} className="flex gap-2 text-sm leading-snug text-[var(--ink-muted)]">
                <span className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${i.level === "error" ? "bg-[var(--danger-ink)]" : "bg-[var(--accent-hot)]"}`} />
                <span>
                  {i.level === "error" ? <strong className="font-semibold text-[var(--danger-ink)]">Must fix: </strong> : null}
                  {i.message}
                </span>
              </li>
            ))}
          </ul>
          {canWrite ? (
            <Button small className="mt-3" disabled={locked} onClick={() => onFix(scene, list)}>
              Fix for me
            </Button>
          ) : null}
        </section>
      ))}
    </div>
  );
}

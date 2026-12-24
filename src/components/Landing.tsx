"use client";

import Link from "next/link";
import Image from "next/image";
import type { ReactNode } from "react";
import { BrandMark, BrandWordmark, Sparkle } from "@/components/BrandLogo";
import { LongSample } from "@/components/SampleExplainer";
import { LiveSample } from "@/components/studio/LiveSample";
import { LOOKS } from "@/components/studio/LookPicker";
import { ON_DEVICE } from "@/lib/where";
import { THEME_INFO } from "@/studio/themes";

const MODES: { title: string; body: string; href: string; icon: ReactNode }[] = [
  {
    title: "Explainer video",
    body: "Drawings, graphs, formulas, 3D models and narration, from half a minute to five, in wide, tall or square.",
    href: "/examples",
    icon: <path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5zM10 9v6l5-3z" />,
  },
  {
    title: "Podcast",
    body: "A two-voice conversation with chapters and a transcript, for when your eyes are busy.",
    href: "/examples#bayes-base-rates",
    icon: <path d="M12 4a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V7a3 3 0 0 1 3-3zM6 11a6 6 0 0 0 12 0M12 17v3M9 20h6" />,
  },
  {
    title: "Quiz",
    body: "Questions tied to each teaching step, scored with explanations, so you know it stuck.",
    href: "/examples#unit-circle-quiz",
    icon: <path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01M4 12a8 8 0 1 0 16 0 8 8 0 0 0-16 0z" />,
  },
  {
    title: "Interactive lab",
    body: "Drag the sliders yourself: predict, test, and find the reason, phase by phase.",
    href: "/examples#projectile-angle-explorer",
    icon: <path d="M5 8h8M17 8h2M5 16h2M11 16h8M15 6v4M9 14v4" />,
  },
  {
    title: "Understand documents",
    body: "Drop a PDF, deck, or doc. Click any block for explanations, formulas, figures, or a quiz.",
    href: "/understand",
    icon: <path d="M7 3.5h7l4 4V19a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 19V5a1.5 1.5 0 0 1 1-1.5zM14 3.5V8h4M9 12.5h6M9 16h4" />,
  },
  {
    title: ON_DEVICE ? "Paper to video" : "Paper to YouTube",
    body: ON_DEVICE ? "Attach a paper. Statements are matched to a quote in it, so the video says what the paper says." : "Attach a paper. Statements are matched to a quote in it, and the finished video can go straight to your channel.",
    href: "/",
    icon: <path d="M3.5 12c0-3 .3-4.6.9-5.3.6-.7 2.6-1.2 7.6-1.2s7 .5 7.6 1.2c.6.7.9 2.3.9 5.3s-.3 4.6-.9 5.3c-.6.7-2.6 1.2-7.6 1.2s-7-.5-7.6-1.2c-.6-.7-.9-2.3-.9-5.3zM10.5 9.5v5l4-2.5z" />,
  },
];

const STEPS: { title: string; body: string }[] = [
  {
    title: "Ask, or attach",
    body: "Describe the idea, or drop lecture notes, slides, or a paper and leave the prompt blank.",
  },
  {
    title: "Play the draft",
    body: "It arrives as a video you can watch at once. No voice is recorded and nothing is rendered yet.",
  },
  {
    title: "Say what to change",
    body: "“Make this simpler.” “Show it instead.” Or type over any word yourself. Only that part changes, and you can undo it.",
  },
  {
    title: "Check, then export",
    body: "Sums are calculated and quotes are looked up. Anything else is listed for you to confirm. The file is then made on your own device.",
  },
];

function SectionHeading({ eyebrow, title, children }: { eyebrow: string; title: ReactNode; children?: ReactNode }) {
  return (
    <div className="max-w-2xl">
      <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--accent)]">{eyebrow}</p>
      <h2 className="mt-3 font-[family-name:var(--font-display)] text-3xl font-semibold leading-[1.1] tracking-[-0.03em] text-[var(--ink)] sm:text-[2.6rem]">
        {title}
      </h2>
      {children && <p className="mt-4 text-base leading-relaxed text-[var(--ink-muted)] sm:text-lg">{children}</p>}
    </div>
  );
}

export function Landing() {
  return (
    <div className="relative w-full">
      {/* Hero */}
      <section className="mx-auto grid w-full max-w-6xl items-center gap-12 px-4 pb-16 pt-10 sm:px-6 sm:pt-24 lg:grid-cols-[1.05fr_1fr] lg:gap-16 lg:pb-24 lg:pt-28">
        <div className="animate-rise">
          <p className="inline-flex items-center gap-2 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3.5 py-1.5 text-[13px] text-[var(--ink-muted)]">
            <Sparkle className="h-3.5 w-3.5 text-[var(--mascot-spark)]" />
            Videos · podcasts · quizzes · interactive labs
          </p>
          <h1 className="mt-6 font-[family-name:var(--font-display)] text-[2.75rem] font-semibold leading-[1.02] tracking-[-0.045em] text-[var(--ink)] sm:text-6xl lg:text-[4.4rem]">
            Explain anything until it{" "}
            <span className="landing-clicks relative inline-block italic text-[var(--accent)]">clicks.</span>
          </h1>
          <p className="mt-6 max-w-xl text-lg leading-relaxed text-[var(--ink-muted)]">
            Anything from a flat tyre to a research paper. Type it or attach a file, and get a video you
            can play, change in plain words, and share. This one is live: pick a topic and a look.
          </p>
          <div className="mt-9 flex flex-wrap items-center gap-3">
            <Link
              href="/login"
              className="inline-flex items-center gap-2 rounded-full bg-[var(--accent)] px-7 py-3.5 text-base font-semibold text-[var(--on-accent)] shadow-[0_10px_30px_-10px_var(--accent)] transition hover:-translate-y-0.5 hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-deep)]"
            >
              Start with Google
              <span aria-hidden>→</span>
            </Link>
            <Link
              href="/examples"
              className="inline-flex items-center rounded-full border border-[var(--line)] px-6 py-3.5 text-base text-[var(--ink)] transition hover:border-[var(--accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            >
              See what it makes
            </Link>
          </div>
          <p className="mt-6 text-sm text-[var(--ink-muted)]">
            Also works inside ChatGPT, Claude, and Cursor.{" "}
            <Link href="/connect" className="text-[var(--accent)] underline-offset-4 hover:underline">
              Connect it →
            </Link>
          </p>
        </div>

        <div className="animate-rise-delay relative mx-auto w-full max-w-lg lg:max-w-none">
          <BrandMark
            size={130}
            animated
            className="pointer-events-none absolute -right-2 -top-28 z-10 hidden sm:block lg:-right-6 lg:-top-32"
          />
          <LiveSample />
        </div>
      </section>

      {/* Looks */}
      <section className="border-y border-[var(--line)] bg-[var(--surface)] py-16 sm:py-20">
        <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
          <SectionHeading eyebrow="Your taste" title="Nine looks, one click apart.">
            Each has its own type, line and texture. Change it at any time; the words and the timing stay as they are.
          </SectionHeading>
          <ul className="mt-10 grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3">
            {LOOKS.map((look) => (
              <li key={look}>
                <Image src={`/looks/${look}.jpg`} alt="" width={640} height={360} unoptimized className="aspect-video w-full rounded-xl border border-[var(--line)] object-cover" />
                <p className="mt-2.5 text-[15px] font-semibold text-[var(--ink)]">{THEME_INFO[look].label}</p>
                <p className="text-sm leading-snug text-[var(--ink-muted)]">{THEME_INFO[look].mood.split(";")[0]}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Modes */}
      <section className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
        <SectionHeading eyebrow="One idea, many doors" title="Learn it the way it sticks for you.">
          The same teaching plan becomes whichever format clicks: watch it, hear it, test yourself, or
          take it apart with your own hands.
        </SectionHeading>
        <ul className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {MODES.filter((mode) => !ON_DEVICE || mode.href !== "/understand").map((mode) => (
            <li key={mode.title}>
              <Link
                href={mode.href}
                className="group flex h-full flex-col rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6 transition hover:border-[var(--accent)] hover:bg-[var(--surface-inset)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--glow)] text-[var(--accent)]">
                  <svg
                    viewBox="0 0 24 24"
                    className="h-6 w-6"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden
                  >
                    {mode.icon}
                  </svg>
                </span>
                <span className="mt-5 text-lg font-semibold text-[var(--ink)]">{mode.title}</span>
                <span className="mt-2 text-[15px] leading-relaxed text-[var(--ink-muted)]">{mode.body}</span>
                <span className="mt-auto pt-5 text-sm text-[var(--accent)] opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100">
                  Take a look →
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      {/* How it works */}
      <section className="mx-auto w-full max-w-6xl px-4 pb-16 sm:px-6 sm:pb-24">
        <SectionHeading eyebrow="How it works" title={<>You stay the director.</>}>
          You can see and change every word before a voice is recorded, and you can see which
          statements were checked and how.
        </SectionHeading>
        <ol className="mt-12 grid gap-8 md:grid-cols-4 md:gap-6">
          {STEPS.map((step, i) => (
            <li key={step.title} className="relative">
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--accent)] font-[family-name:var(--font-display)] text-base font-semibold text-[var(--accent)]">
                  {i + 1}
                </span>
                {i < STEPS.length - 1 && (
                  <span className="hidden h-px flex-1 bg-gradient-to-r from-[var(--accent)] to-transparent opacity-50 md:block" aria-hidden />
                )}
              </div>
              <h3 className="mt-4 text-lg font-semibold text-[var(--ink)]">{step.title}</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-[var(--ink-muted)]">{step.body}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* Long form */}
      <LongSample>
        <SectionHeading eyebrow="It scales" title="From a 12-second loop to a full lecture.">
          This 27-minute narrated walkthrough of building cooling demand was made with the first
          version of Now I Get It, scene by scene.
        </SectionHeading>
      </LongSample>

      {/* Connector */}
      <section className="mx-auto w-full max-w-6xl px-4 pb-16 sm:px-6 sm:pb-24">
        <div className="grid items-center gap-10 lg:grid-cols-2">
          <SectionHeading eyebrow="In your chat" title="Already talking to ChatGPT, Claude, or Cursor?">
            Add Now I Get It as a connector. Your assistant writes the video, we check it, and you
            open it here to watch, change and export it. No API key to paste.
          </SectionHeading>
          <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface-inset)] p-5 font-mono text-[13px] leading-relaxed text-[var(--ink)]">
            <p className="text-[var(--ink-muted)]">you →</p>
            <p className="mt-1">
              Make a one-minute video about why bread rises. My eight-year-old should understand it.
            </p>
            <p className="mt-4 text-[var(--ink-muted)]">assistant →</p>
            <p className="mt-1">
              <span className="text-[var(--accent)]">create_video</span> ·{" "}
              <span className="text-[var(--accent)]">preview_video</span> ·{" "}
              <span className="text-[var(--accent)]">render_video</span>
            </p>
            <p className="mt-1 text-[var(--ink-muted)]">✓ Why bread rises (0:52). Open it to watch and edit.</p>
            <Link
              href="/connect"
              className="mt-5 inline-flex font-sans text-sm text-[var(--accent)] underline-offset-4 hover:underline"
            >
              Set up the connector →
            </Link>
          </div>
        </div>
      </section>

      {/* Final CTA */}
      <section className="mx-auto w-full max-w-6xl px-4 pb-20 sm:px-6 sm:pb-28">
        <div className="landing-cta relative overflow-hidden rounded-3xl border border-[var(--line)] px-6 py-14 text-center sm:px-12 sm:py-16">
          <BrandMark size={112} animated className="mx-auto" />
          <h2 className="mx-auto mt-6 max-w-xl font-[family-name:var(--font-display)] text-3xl font-semibold leading-[1.1] tracking-[-0.03em] text-[var(--ink)] sm:text-[2.6rem]">
            What should finally make sense today?
          </h2>
          <Link
            href="/login"
            className="mt-8 inline-flex items-center gap-2 rounded-full bg-[var(--accent)] px-8 py-3.5 text-base font-semibold text-[var(--on-accent)] transition hover:-translate-y-0.5 hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            Start with Google <span aria-hidden>→</span>
          </Link>
          <p className="mt-4 text-sm text-[var(--ink-muted)]">{ON_DEVICE ? "Your videos stay in your browser. We keep no copy." : "Your jobs and videos stay private to your account."}</p>
        </div>
      </section>

      <footer className="border-t border-[var(--line)]">
        <div className="mx-auto flex w-full max-w-6xl flex-col items-center justify-between gap-3 px-4 py-6 text-sm text-[var(--ink-muted)] sm:flex-row sm:px-6">
          <BrandWordmark size="sm" className="!text-base" />
          <nav aria-label="Footer" className="flex flex-wrap justify-center gap-x-5 gap-y-1">
            <Link href="/examples" className="hover:text-[var(--ink)]">Examples</Link>
            <Link href="/learn" className="hover:text-[var(--ink)]">Learn</Link>
            {ON_DEVICE ? null : <Link href="/understand" className="hover:text-[var(--ink)]">Understand</Link>}
            <Link href="/connect" className="hover:text-[var(--ink)]">Connect</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}

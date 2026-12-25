"use client";

import Link from "next/link";
import type { PointerEvent, ReactNode } from "react";
import { Reveal } from "@/components/Reveal";
import { ON_DEVICE } from "@/lib/where";
import { DOCUMENT, LAB, PAPER, PODCAST, QUIZ, VIDEO } from "./scenes";

const MODES: { title: string; body: string; href: string; scene: ReactNode; wide?: boolean }[] = [
  {
    title: "Explainer video",
    body: "Drawings, graphs, formulas, 3D models and narration, from half a minute to five, in wide, tall or square.",
    href: "/examples",
    scene: VIDEO,
    wide: true,
  },
  {
    title: "Podcast",
    body: "A two-voice conversation with chapters and a transcript, for when your eyes are busy.",
    href: "/examples#bayes-base-rates",
    scene: PODCAST,
  },
  {
    title: "Quiz",
    body: "Questions tied to each teaching step, scored with explanations, so you know it stuck.",
    href: "/examples#unit-circle-quiz",
    scene: QUIZ,
  },
  {
    title: "Understand documents",
    body: "Drop a PDF, deck, or doc. Click any block for explanations, formulas, figures, or a quiz.",
    href: "/understand",
    scene: DOCUMENT,
    wide: true,
  },
  {
    title: "Interactive lab",
    body: "Drag the sliders yourself: predict, test, and find the reason, phase by phase.",
    href: "/examples#projectile-angle-explorer",
    scene: LAB,
  },
  {
    title: ON_DEVICE ? "Paper to video" : "Paper to YouTube",
    body: ON_DEVICE ? "Attach a paper. Statements are matched to a quote in it, so the video says what the paper says." : "Attach a paper. Statements are matched to a quote in it, and the finished video can go straight to your channel.",
    href: "/",
    scene: PAPER,
    wide: !ON_DEVICE,
  },
];

/** Runs a card's drawing again from the start. */
function replay(e: PointerEvent<HTMLElement>) {
  if (e.pointerType !== "mouse") return;
  for (const move of e.currentTarget.getAnimations({ subtree: true })) {
    // Only the drawings: a colour that is changing on hover is a transition.
    if (!(move instanceof CSSAnimation) || !move.animationName.startsWith("sc-")) continue;
    move.currentTime = 0;
    move.play();
  }
}

export function Modes() {
  return (
    <ul className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {MODES.filter((mode) => !ON_DEVICE || mode.href !== "/understand").map((mode) => (
        <Reveal as="li" key={mode.title} at={0.45} className={`mode ${mode.wide ? "sm:col-span-2" : ""}`}>
          <Link
            href={mode.href}
            onPointerEnter={replay}
            className="group flex h-full flex-col overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--surface)] transition-colors duration-300 hover:border-[var(--accent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            <span className="block border-b border-[var(--line)] bg-[var(--surface-inset)] px-2 py-5">{mode.scene}</span>
            <span className="flex flex-1 flex-col p-6">
              <span className="font-[family-name:var(--font-display)] text-xl font-semibold tracking-[-0.02em] text-[var(--ink)]">
                {mode.title}
                <span aria-hidden className="ml-2 inline-block text-[var(--accent)] opacity-0 transition duration-300 group-hover:translate-x-1 group-hover:opacity-100 group-focus-visible:opacity-100">
                  →
                </span>
              </span>
              <span className="mt-2 max-w-xl text-[15px] leading-relaxed text-[var(--ink-muted)]">{mode.body}</span>
            </span>
          </Link>
        </Reveal>
      ))}
    </ul>
  );
}

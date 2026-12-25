"use client";

import Link from "next/link";
import { useRef, useState, type CSSProperties } from "react";
import { BrandMark } from "@/components/BrandLogo";
import { LiveSample } from "@/components/studio/LiveSample";
import { Icon } from "@/components/studio/ui";
import { useDots, type Topic } from "./useDots";

const TOPICS = ["crispr", "tyre", "descent", "bread"] as const;
const ASKED: Record<Topic, string> = {
  crispr: "How does gene editing work?",
  tyre: "How do I fix a flat tyre?",
  descent: "What is gradient descent?",
  bread: "Why does bread rise?",
};
/** How far each letter of "clicks." sits out of line until it does. */
const LOOSE = [["-7deg", "0.05em"], ["6deg", "-0.07em"], ["-5deg", "-0.02em"], ["9deg", "0.06em"], ["-8deg", "-0.05em"], ["7deg", "0.04em"], ["0deg", "-0.16em"]];

export function Hero() {
  const hero = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const figure = useRef<HTMLDivElement>(null);
  const player = useRef<HTMLDivElement>(null);
  const lean = useRef<HTMLDivElement>(null);
  // The player shows whatever just clicked, until it has been watched or chosen. Asking for another moves it on.
  const [chosen, setChosen] = useState<Topic | null>(null);
  const { topic, got, paused, failed, setPaused, next } = useDots({ hero, canvas, figure, player, lean }, TOPICS, (asked) => setChosen((was) => was && asked));

  function watch() {
    setChosen(topic);
    player.current?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center" });
  }

  return (
    <section ref={hero} data-got={got} className="hero relative pb-20 sm:pb-28">
      <canvas ref={canvas} aria-hidden className="pointer-events-none absolute left-1/2 top-0 -translate-x-1/2" />
      <div className="relative mx-auto grid w-full max-w-6xl items-center gap-x-10 gap-y-6 px-4 pt-10 sm:px-6 sm:pt-14 lg:grid-cols-[1.12fr_1fr]">
        <div>
          <h1 className="font-[family-name:var(--font-display)] text-[3.1rem] font-semibold leading-[1] tracking-[-0.045em] text-[var(--ink)] sm:text-7xl lg:text-[5.4rem]">
            {["Explain", "anything", "until", "it"].map((word, i) => (
              <span key={word} className="hero-word" style={{ "--i": i } as CSSProperties}>
                {word}{" "}
              </span>
            ))}
            <span className="hero-clicks" style={{ "--i": 4 } as CSSProperties}>
              <span className="sr-only">clicks.</span>
              {[..."clicks."].map((letter, i) => (
                <span key={i} aria-hidden style={{ "--r": LOOSE[i][0], "--y": LOOSE[i][1], "--i": i } as CSSProperties}>
                  {letter}
                </span>
              ))}
            </span>
          </h1>
          <div className="hero-rest">
            <p className="mt-7 max-w-xl text-lg leading-relaxed text-[var(--ink-muted)] sm:text-xl sm:leading-relaxed">
              Anything from a flat tyre to a research paper. Type it or attach a file, and get a video you can play,
              change in plain words, and share.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link
                href="/login"
                className="group inline-flex items-center gap-2 rounded-full bg-[var(--accent)] px-7 py-3.5 text-base font-semibold text-[var(--on-accent)] shadow-[0_10px_30px_-10px_var(--accent)] transition hover:brightness-110 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-deep)]"
              >
                Start with Google
                <span aria-hidden className="transition-transform duration-300 group-hover:translate-x-1">→</span>
              </Link>
              <Link
                href="/examples"
                className="inline-flex items-center rounded-full border border-[var(--line)] px-6 py-3.5 text-base text-[var(--ink)] transition hover:border-[var(--accent)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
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
        </div>

        <div className="mx-auto w-full max-w-[20rem] sm:max-w-[27rem] lg:max-w-[30rem]">
          <div ref={figure} onClick={next} className="grid aspect-square w-full cursor-pointer place-items-center">
            {failed ? <BrandMark size={260} animated /> : null}
          </div>
          <div className="flex items-center gap-3">
            <BrandMark size={84} animated mood={got ? "aha" : "puzzled"} className="shrink-0" />
            <div className="hero-bubble relative min-w-0 flex-1 rounded-2xl border border-[var(--line)] bg-[var(--bg-mid)] px-4 py-3">
              <p key={topic} className="hero-asked font-[family-name:var(--font-display)] text-lg font-semibold leading-snug tracking-[-0.02em] text-[var(--ink)]">
                {ASKED[topic]}
              </p>
              <div className="mt-1 flex items-center gap-4 text-sm">
                <button type="button" onClick={watch} className="text-[var(--accent)] underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]">
                  Watch it ↓
                </button>
                {failed ? null : (
                  <>
                    <button type="button" onClick={next} className="text-[var(--ink-muted)] underline-offset-4 hover:text-[var(--ink)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]">
                      Another one
                    </button>
                    <button
                      type="button"
                      aria-label={paused ? "Resume the animation" : "Pause the animation"}
                      onClick={() => setPaused(!paused)}
                      className="-mr-1.5 ml-auto grid h-8 w-8 place-items-center rounded-full text-[var(--ink-muted)] transition hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] motion-reduce:hidden"
                    >
                      <Icon name={paused ? "play" : "pause"} className="h-4 w-4" />
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div ref={player} className="relative mx-auto mt-14 w-full max-w-5xl px-4 sm:mt-16 sm:px-6 [perspective:1600px]">
        <div ref={lean} className="origin-top">
          <LiveSample value={chosen ?? topic} onPick={setChosen} onSeen={() => setChosen((was) => was ?? topic)} />
        </div>
        <p className="mt-5 text-center text-[15px] text-[var(--ink-muted)]">
          Not a recording. Your browser is drawing this now, so you can switch the topic or the look while it plays.
        </p>
      </div>
    </section>
  );
}

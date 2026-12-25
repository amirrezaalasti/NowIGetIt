"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/studio/ui";

const STEPS = [
  { title: "Ask, or attach", body: "Describe the idea, or drop lecture notes, slides, or a paper and leave the prompt blank." },
  { title: "Play the draft", body: "It arrives as a video you can watch at once. No voice is recorded and nothing is rendered yet." },
  { title: "Say what to change", body: "“Make this simpler.” “Give it the chalkboard look.” Or type over any word yourself. Only that part changes, and you can undo it." },
  { title: "Check, then export", body: "Sums are calculated and quotes are looked up. Anything else is listed for you to confirm. The file is then made on your own device." },
];

/** Shows each step happening to one video as the reader reaches it. */
export function Steps() {
  const list = useRef<HTMLOListElement>(null);
  const [now, setNow] = useState(0);

  useEffect(() => {
    const items = [...list.current!.children];
    // Whichever step crosses a line a little below the middle of the screen.
    const watch = new IntersectionObserver((seen) => seen.forEach((e) => e.isIntersecting && setNow(items.indexOf(e.target))), { rootMargin: "-58% 0px -41% 0px" });
    items.forEach((el) => watch.observe(el));
    return () => watch.disconnect();
  }, []);

  return (
    <div className="mt-10 grid gap-x-14 lg:grid-cols-[1.15fr_1fr]">
      <div className="sticky top-[4.1rem] z-10 -mx-4 self-start bg-[var(--bg-mid)] px-4 py-4 sm:-mx-6 sm:px-6 lg:top-[max(6rem,calc(50vh-14rem))] lg:m-0 lg:bg-transparent lg:p-0" aria-hidden>
        <div data-step={now} className="demo relative mx-auto aspect-[16/11.4] w-full max-w-md overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--bg-deep)] shadow-[0_40px_80px_-50px_rgba(0,0,0,0.6)] lg:max-w-none">
          <div className="demo-picture absolute inset-x-0 top-0 aspect-video overflow-hidden">
            <Image src="/landing/bread.webp" alt="" fill unoptimized className="object-cover" />
            {/* Cut away until its step, and Chrome does not fetch a lazy picture that is cut away. */}
            <Image src="/landing/bread-chalk.webp" alt="" fill unoptimized loading="eager" fetchPriority="low" className="demo-chalk object-cover" />
          </div>

          <div className="demo-ask absolute inset-0 grid place-items-center p-[7%]">
            <div className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg-mid)] p-[5%] text-[clamp(0.95rem,3.9vw,1.3rem)] leading-snug text-[var(--ink)] lg:text-xl">
              <p className="demo-typed">Why does bread rise? My eight-year-old should understand it.</p>
              <p className="mt-[8%] flex items-center justify-between text-sm text-[var(--ink-muted)]">
                <span className="inline-flex items-center gap-1.5">
                  <Icon name="clip" /> Use my file
                </span>
                <span className="rounded-full bg-[var(--accent)] px-3.5 py-1.5 font-semibold text-[var(--on-accent)]">Make a draft</span>
              </p>
            </div>
          </div>

          <div className="demo-said absolute bottom-[27%] right-[4%] rounded-2xl rounded-br-sm bg-[var(--accent)] px-3.5 py-2 text-sm font-semibold text-[var(--on-accent)] shadow-lg sm:text-base">Give it the chalkboard look.</div>

          <div className="absolute inset-x-0 bottom-0 flex h-[21.1%] items-center px-[4%] text-sm text-[var(--ink)] sm:text-[15px]">
            <div className="demo-bar demo-play flex w-full items-center gap-3">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[var(--accent)] text-[var(--on-accent)]">
                <Icon name="play" />
              </span>
              <span className="h-1 flex-1 overflow-hidden rounded-full bg-[var(--line)]">
                <span className="demo-time block h-full origin-left rounded-full bg-[var(--accent)]" />
              </span>
              <span className="text-[var(--ink-muted)]">Draft</span>
            </div>
            <div className="demo-bar demo-check flex w-full items-center gap-x-4">
              <span className="inline-flex min-w-0 items-center gap-2">
                <span className="demo-tick grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[var(--accent)] text-[var(--on-accent)]">
                  <Icon name="check" className="h-3.5 w-3.5" />
                </span>
                <span className="truncate">Yeast turns sugar into gas</span>
              </span>
              <span className="demo-file ml-auto shrink-0 rounded-full border border-[var(--accent)] px-3.5 py-1.5 font-semibold">Export</span>
            </div>
          </div>
        </div>
      </div>

      <ol ref={list} className="lg:py-[8vh]">
        {STEPS.map((step, i) => (
          <li key={step.title} className={`step flex min-h-[46vh] flex-col justify-center py-6 lg:min-h-[44vh] ${i <= now ? "step-on" : ""}`} aria-current={i === now ? "step" : undefined}>
            <span className="font-[family-name:var(--font-display)] text-5xl font-semibold italic leading-none tracking-[-0.04em] text-[var(--accent)]">{i + 1}</span>
            <h3 className="mt-4 font-[family-name:var(--font-display)] text-2xl font-semibold tracking-[-0.02em] text-[var(--ink)] sm:text-3xl">{step.title}</h3>
            <p className="mt-3 max-w-md text-base leading-relaxed text-[var(--ink-muted)] sm:text-lg sm:leading-relaxed">{step.body}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}

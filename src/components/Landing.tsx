"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { BrandMark, BrandWordmark } from "@/components/BrandLogo";
import { Reveal } from "@/components/Reveal";
import { LongSample } from "@/components/SampleExplainer";
import { ChatDemo } from "@/components/landing/ChatDemo";
import { Hero } from "@/components/landing/Hero";
import { LookSlices } from "@/components/landing/LookSlices";
import { Modes } from "@/components/landing/Modes";
import { Steps } from "@/components/landing/Steps";
import { ON_DEVICE } from "@/lib/where";

function Heading({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <Reveal className="arrive max-w-2xl" at={0.4}>
      <h2 className="font-[family-name:var(--font-display)] text-[2.1rem] font-semibold leading-[1.06] tracking-[-0.035em] text-balance text-[var(--ink)] sm:text-5xl">{title}</h2>
      {children && <p className="mt-4 text-base leading-relaxed text-[var(--ink-muted)] sm:text-lg">{children}</p>}
    </Reveal>
  );
}

export function Landing() {
  return (
    <div className="relative w-full">
      <Hero />

      <section className="border-y border-[var(--line)] bg-[var(--surface)] py-16 sm:py-24">
        <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
          <Heading title="Nine looks, one click apart.">
            Each has its own type, line and texture. Change it at any time; the words and the timing stay as they are.
          </Heading>
          <LookSlices />
        </div>
      </section>

      <section className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
        <Heading title="Learn it the way it sticks for you.">
          The same teaching plan becomes whichever format clicks: watch it, hear it, test yourself, or take it apart
          with your own hands.
        </Heading>
        <Modes />
      </section>

      <section className="mx-auto w-full max-w-6xl px-4 pb-16 sm:px-6 sm:pb-24">
        <Heading title="You stay the director.">
          You can see and change every word before a voice is recorded, and you can see which statements were checked and
          how.
        </Heading>
        <Steps />
      </section>

      <LongSample>
        <Heading title="From a 12-second loop to a full lecture.">
          This 27-minute narrated walkthrough of building cooling demand was made with the first version of Now I Get It,
          scene by scene.
        </Heading>
      </LongSample>

      <section className="mx-auto w-full max-w-6xl px-4 pb-16 sm:px-6 sm:pb-24">
        <div className="grid items-center gap-10 lg:grid-cols-2">
          <Heading title="Already talking to ChatGPT, Claude, or Cursor?">
            Add Now I Get It as a connector. Your assistant writes the video, we check it, and you open it here to watch,
            change and export it. No API key to paste.
          </Heading>
          <ChatDemo />
        </div>
      </section>

      {/* Final CTA */}
      <section className="mx-auto w-full max-w-6xl px-4 pb-20 sm:px-6 sm:pb-28">
        <Reveal className="arrive landing-cta relative overflow-hidden rounded-3xl border border-[var(--line)] px-6 py-14 text-center sm:px-12 sm:py-16" at={0.4}>
          <BrandMark size={132} animated className="mx-auto" />
          <h2 className="mx-auto mt-6 max-w-xl font-[family-name:var(--font-display)] text-3xl font-semibold leading-[1.1] tracking-[-0.03em] text-[var(--ink)] sm:text-[2.6rem]">
            What should finally make sense today?
          </h2>
          <Link
            href="/login"
            className="group mt-8 inline-flex items-center gap-2 rounded-full bg-[var(--accent)] px-8 py-3.5 text-base font-semibold text-[var(--on-accent)] transition hover:brightness-110 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            Start with Google <span aria-hidden className="transition-transform duration-300 group-hover:translate-x-1">→</span>
          </Link>
          <p className="mt-4 text-sm text-[var(--ink-muted)]">{ON_DEVICE ? "Your videos stay in your browser. We keep no copy." : "Your jobs and videos stay private to your account."}</p>
        </Reveal>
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

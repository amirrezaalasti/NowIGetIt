"use client";

import Link from "next/link";
import { useCallback, useState, type ReactNode } from "react";

const SAMPLE_SRC =
  process.env.NEXT_PUBLIC_SAMPLE_VIDEO_URL || "/samples/cooling-demand.mp4";
const SAMPLE_POSTER =
  process.env.NEXT_PUBLIC_SAMPLE_POSTER_URL || "/samples/cooling-demand.jpg";

/** The long recorded sample. It is too large to ship with the site, so where its host is away, so is this section. */
export function LongSample({ children }: { children: ReactNode }) {
  const [gone, setGone] = useState(false);
  // The file may have failed before this code ran, so ask as well as listen.
  const check = useCallback((el: HTMLVideoElement | null) => {
    if (el && (el.error || el.networkState === HTMLMediaElement.NETWORK_NO_SOURCE)) setGone(true);
  }, []);
  if (gone) return null;
  return (
    <section className="mx-auto w-full max-w-6xl px-4 pb-16 sm:px-6 sm:pb-24">
      <div className="grid items-center gap-10 rounded-3xl border border-[var(--line)] bg-[var(--surface)] p-6 sm:p-10 lg:grid-cols-[0.8fr_1.2fr]">
        {children}
        <figure>
          <div className="overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--surface-video)]">
            <video ref={check} onError={() => setGone(true)} className="aspect-video w-full" src={SAMPLE_SRC} poster={SAMPLE_POSTER} controls playsInline preload="metadata" />
          </div>
          <figcaption className="mt-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm text-[var(--ink-muted)]">
            <span>Sample explainer · cooling demand with voiceover</span>
            <Link href="/examples" className="text-[var(--accent)] hover:underline">
              More examples, made from a chat →
            </Link>
          </figcaption>
        </figure>
      </div>
    </section>
  );
}

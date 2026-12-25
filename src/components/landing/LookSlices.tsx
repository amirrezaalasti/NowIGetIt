"use client";

import Image from "next/image";
import { useState, type CSSProperties, type PointerEvent } from "react";
import { Reveal } from "@/components/Reveal";
import { LOOKS, type LookName } from "@/components/studio/LookPicker";
import { THEME_INFO } from "@/studio/themes";

const SLANT = 2.4;

/** Where each slice starts and ends, in per cent across, for the look that is picked or pointed at. */
function edges(picked: number, near: number): number[] {
  const share = LOOKS.map((_, i): number => (picked >= 0 ? (i === picked ? 1 : 0) : near < 0 ? 1 : i === near ? 5.5 : 0.8));
  const all = share.reduce((a, b) => a + b);
  const out = [0];
  for (const s of share) out.push(out[out.length - 1] + s / all);
  return out.map((at) => at * (100 + 2 * SLANT) - SLANT);
}

/** One picture cut into nine looks. */
export function LookSlices() {
  const [picked, setPicked] = useState<LookName | null>(null);
  const [near, setNear] = useState(-1);
  const at = edges(picked ? LOOKS.indexOf(picked) : -1, near);
  const named = picked ?? (near >= 0 ? LOOKS[near] : null);

  const follow = (e: PointerEvent<HTMLElement>) => {
    if (e.pointerType !== "mouse") return;
    // Read from even slices, so the one being pointed at does not run away as it grows.
    const box = e.currentTarget.getBoundingClientRect();
    setNear(Math.min(LOOKS.length - 1, Math.max(0, Math.floor(((e.clientX - box.left) / box.width) * LOOKS.length))));
  };
  const choose = (look: LookName) => setPicked(picked === look ? null : look);

  return (
    <Reveal className="slices mt-10" at={0.35}>
      <div
        className="relative aspect-video w-full cursor-pointer overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--bg-mid)]"
        onPointerMove={follow}
        onPointerLeave={() => setNear(-1)}
        onClick={() => (picked ? setPicked(null) : near >= 0 && setPicked(LOOKS[near]))}
      >
        {LOOKS.map((look, i) => {
          const [a, b] = [at[i], at[i + 1] + (at[i + 1] > at[i] ? 0.4 : 0)];
          return (
            <Image
              key={look}
              src={`/looks/large/${look}.webp`}
              alt={i ? "" : "One drawing of why the sky is blue, shown in nine looks side by side"}
              fill
              unoptimized
              className="slice object-cover"
              style={{ "--i": i, clipPath: `polygon(${a + SLANT}% 0, ${b + SLANT}% 0, ${b - SLANT}% 100%, ${a - SLANT}% 100%)` } as CSSProperties}
            />
          );
        })}
      </div>
      <div className="mt-4 flex flex-wrap gap-1.5 sm:gap-2">
        {LOOKS.map((look) => (
          <button
            key={look}
            type="button"
            aria-pressed={picked === look}
            onClick={() => choose(look)}
            onPointerEnter={(e) => e.pointerType === "mouse" && !picked && setNear(LOOKS.indexOf(look))}
            onPointerLeave={() => setNear(-1)}
            className={`inline-flex min-h-10 items-center gap-2 rounded-full border px-3.5 text-[15px] transition active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${named === look ? "border-[var(--accent)] text-[var(--ink)]" : "border-[var(--line)] text-[var(--ink-muted)] hover:text-[var(--ink)]"}`}
          >
            <span aria-hidden className="grid h-4 w-4 place-items-center rounded-full border border-[var(--line)]" style={{ background: THEME_INFO[look].colors.bg }}>
              <span className="h-2 w-2 rounded-full" style={{ background: THEME_INFO[look].colors.accent }} />
            </span>
            {THEME_INFO[look].label}
          </button>
        ))}
      </div>
      <p className="mt-3 min-h-6 text-[15px] text-[var(--ink-muted)]">
        {named ? `${THEME_INFO[named].label}: ${THEME_INFO[named].mood.split(";")[0]}.` : "Pick one to see the whole picture in it."}
      </p>
    </Reveal>
  );
}

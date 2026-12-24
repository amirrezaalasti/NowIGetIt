"use client";

import Image from "next/image";
import { THEME_INFO } from "@/studio/themes";
import type { VideoSpec } from "@/studio/spec";

export type LookName = VideoSpec["theme"];
export const LOOKS = Object.keys(THEME_INFO) as LookName[];
const short = (mood: string) => mood.split(";")[0].split(",").slice(0, 2).join(",");

export function LookPicker({ value, onChange, auto = false, disabled = false, columns = "grid-cols-3 sm:grid-cols-5" }: { value: LookName | null; onChange: (look: LookName | null) => void; auto?: boolean; disabled?: boolean; columns?: string }) {
  const card = (selected: boolean) =>
    `group flex flex-col items-stretch rounded-xl border p-1 text-left transition disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${selected ? "border-[var(--accent)] bg-[var(--surface-strong)]" : "border-transparent enabled:hover:border-[var(--line)] enabled:hover:bg-[var(--surface)]"}`;
  return (
    <div role="radiogroup" aria-label="Look" className={`grid gap-1.5 ${columns}`}>
      {auto ? (
        <button type="button" role="radio" aria-checked={value === null} disabled={disabled} onClick={() => onChange(null)} className={card(value === null)}>
          <span className="grid aspect-video w-full place-items-center rounded-lg border border-dashed border-[var(--line)] font-[family-name:var(--font-display)] text-base text-[var(--ink-muted)]">Auto</span>
          <span className="mt-1.5 block px-1 pb-0.5 text-[13px] font-semibold leading-tight text-[var(--ink)]">Pick for me</span>
          <span className="block px-1 pb-1 text-xs leading-snug text-[var(--ink-muted)]">to suit the topic</span>
        </button>
      ) : null}
      {LOOKS.map((look) => (
        <button key={look} type="button" role="radio" aria-checked={value === look} disabled={disabled} title={THEME_INFO[look].mood} onClick={() => onChange(look)} className={card(value === look)}>
          <Image src={`/looks/${look}.jpg`} alt="" width={240} height={135} unoptimized className="aspect-video w-full rounded-lg object-cover" />
          <span className="mt-1.5 block px-1 pb-0.5 text-[13px] font-semibold leading-tight text-[var(--ink)]">{THEME_INFO[look].label}</span>
          <span className="block px-1 pb-1 text-xs leading-snug text-[var(--ink-muted)]">{short(THEME_INFO[look].mood)}</span>
        </button>
      ))}
    </div>
  );
}

"use client";

import type { ButtonHTMLAttributes, ReactNode } from "react";

const RING = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-deep)]";
const LOOK = {
  main: "bg-[var(--accent)] font-semibold text-[var(--on-accent)] enabled:hover:brightness-110",
  line: "border border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] enabled:hover:border-[var(--accent)]",
  quiet: "text-[var(--ink-muted)] enabled:hover:bg-[var(--surface-strong)] enabled:hover:text-[var(--ink)]",
};

export function Button({ look = "line", small, className = "", ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { look?: keyof typeof LOOK; small?: boolean }) {
  return <button type="button" {...rest} className={`inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full transition disabled:cursor-not-allowed disabled:opacity-45 ${small ? "min-h-8 px-3 text-[13px]" : "min-h-10 px-4 text-sm"} ${LOOK[look]} ${RING} ${className}`} />;
}

export function Spinner() {
  return <span aria-hidden className="inline-block h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-current border-r-transparent motion-reduce:animate-none" />;
}

export function Note({ tone = "plain", children }: { tone?: "plain" | "bad"; children: ReactNode }) {
  return (
    <div
      role={tone === "bad" ? "alert" : undefined}
      className={`rounded-xl border px-3.5 py-2.5 text-sm leading-relaxed ${tone === "bad" ? "border-[var(--danger-line)] bg-[var(--danger-bg)] text-[var(--danger-ink)]" : "border-[var(--line)] bg-[var(--surface)] text-[var(--ink-muted)]"}`}
    >
      {children}
    </div>
  );
}

export const FIELD = "w-full rounded-lg border border-[var(--line)] bg-[var(--surface-inset)] px-3 py-2 text-sm text-[var(--ink)] outline-none transition placeholder:text-[var(--ink-muted)]/70 focus:border-[var(--accent)]";

export const Label = ({ children }: { children: ReactNode }) => <span className="text-[13px] font-semibold text-[var(--ink)]">{children}</span>;

const PATHS = {
  play: <path d="M8 5.5v13l10.5-6.5z" fill="currentColor" stroke="none" />,
  pause: <path d="M8 6v12M16 6v12" strokeWidth="3.4" />,
  undo: <path d="M8 5 4 9l4 4M4 9h10a6 6 0 0 1 0 12h-3" />,
  up: <path d="m6 14 6-6 6 6" />,
  down: <path d="m6 10 6 6 6-6" />,
  bin: <path d="M5 7h14M10 7V4.5h4V7M7 7l1 12.5h8L17 7" />,
  full: <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  clip: <path d="M19 11.5 11.8 18.7a4.2 4.2 0 0 1-6-6L13.4 5a2.8 2.8 0 0 1 4 4l-7.3 7.3a1.4 1.4 0 0 1-2-2L14.8 7.6" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  picture: <path d="M4 5h16v14H4zM4 16l5-5 4 4 2.5-2.5L20 17M15.5 9h.01" />,
};
export function Icon({ name, className = "h-4 w-4" }: { name: keyof typeof PATHS; className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      {PATHS[name]}
    </svg>
  );
}

"use client";

import { useState } from "react";

export function CopyLine({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-start gap-2 rounded-xl bg-[var(--surface-inset)] py-2 pl-3.5 pr-2">
      <code className="min-w-0 flex-1 whitespace-pre-wrap break-all py-1 text-sm leading-relaxed text-[var(--ink)]">{text}</code>
      <button
        type="button"
        aria-label={`Copy ${label}`}
        onClick={() => {
          void navigator.clipboard.writeText(text).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1600);
          });
        }}
        className="shrink-0 rounded-lg px-2.5 py-1 text-[13px] text-[var(--accent)] transition hover:bg-[var(--surface-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

import Link from "next/link";
import { Reveal } from "@/components/Reveal";

const TOOLS = ["create_video", "preview_video", "render_video"];

/** What it looks like from inside a chat app, line by line. */
export function ChatDemo() {
  return (
    <Reveal at={0.5} className="chat rounded-2xl border border-[var(--line)] bg-[var(--bg-mid)] p-5 sm:p-6">
      <p className="chat-line ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-sm bg-[var(--bg-lift)] px-4 py-2.5 leading-relaxed text-[var(--ink)]">
        Make a one-minute video about why bread rises. My eight-year-old should understand it.
      </p>
      <ul className="mt-5 space-y-2 font-mono text-[13px] text-[var(--ink)]">
        {TOOLS.map((tool, i) => (
          <li key={tool} className="chat-tool flex items-center gap-2.5" style={{ animationDelay: `${900 + i * 700}ms` }}>
            <svg viewBox="0 0 20 20" className="h-5 w-5 shrink-0" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <circle className="chat-ring" cx="10" cy="10" r="8" pathLength="1" stroke="var(--accent)" strokeWidth="2" style={{ animationDelay: `${950 + i * 700}ms` }} />
              <path className="chat-tick" d="M6.4 10.4l2.4 2.4 4.8-5.4" pathLength="1" stroke="var(--accent)" strokeWidth="2" style={{ animationDelay: `${1450 + i * 700}ms` }} />
            </svg>
            {tool}
          </li>
        ))}
      </ul>
      <p className="chat-line mt-5 w-fit max-w-[85%] rounded-2xl rounded-bl-sm border border-[var(--line)] px-4 py-2.5 leading-relaxed text-[var(--ink)]" style={{ animationDelay: "3100ms" }}>
        Why bread rises (0:52) is ready. Open it to watch and edit.
      </p>
      <Link href="/connect" className="mt-5 inline-flex text-sm text-[var(--accent)] underline-offset-4 hover:underline">
        Set up the connector →
      </Link>
    </Reveal>
  );
}

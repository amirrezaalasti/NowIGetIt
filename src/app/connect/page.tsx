import type { Metadata } from "next";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import { AppHeader } from "@/components/AppHeader";
import { CopyLine } from "@/components/CopyLine";
import { googleAuthConfigured } from "@/lib/mcp/oauth";
import { ON_DEVICE } from "@/lib/where";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Connect your chat app — Now I Get It" };

async function siteUrl(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") || h.get("host") || "localhost:3000";
  const proto = h.get("x-forwarded-proto") || (host.includes("localhost") || host.startsWith("127.") ? "http" : "https");
  return `${proto}://${host}`;
}

const ASKS = [
  "Make a one-minute video about why bread rises. My eight-year-old should understand it.",
  "Explain this paper in two minutes for my students, and only use statements that are in it.",
  "Make the second scene simpler, and give the video the chalkboard look.",
  "Now make a tall version of it for Shorts.",
];
const PARTS = [
  { path: "/studio", name: "Videos", what: "Write, check, preview, voice and export videos." },
  { path: "/sources", name: "Documents", what: "Read files, study slides, and ask questions about them." },
  { path: "/learn", name: "Practice", what: "Podcasts, quizzes and labs with sliders." },
  { path: "/classic", name: "Older videos", what: "Retouch videos from the first generator." },
];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-12">
      <h2 className="font-[family-name:var(--font-display)] text-2xl font-semibold tracking-[-0.02em] text-[var(--ink)]">{title}</h2>
      <div className="mt-4 flex flex-col gap-4 leading-relaxed text-[var(--ink-muted)]">{children}</div>
    </section>
  );
}

function How({ name, children }: { name: string; children: ReactNode }) {
  return (
    <details name="how" className="group rounded-xl border border-[var(--line)] bg-[var(--surface)] open:bg-[var(--bg-mid)]">
      <summary className="cursor-pointer rounded-xl px-4 py-3 font-semibold text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]">{name}</summary>
      <div className="flex flex-col gap-3 px-4 pb-4 text-[15px] [&_ol]:flex [&_ol]:list-decimal [&_ol]:flex-col [&_ol]:gap-1.5 [&_ol]:pl-5">{children}</div>
    </details>
  );
}

export default async function ConnectPage() {
  const site = await siteUrl();
  const url = `${site}/api/mcp`;
  const ready = googleAuthConfigured();

  return (
    <main className="relative flex flex-1 flex-col overflow-x-clip bg-atmosphere">
      <div className="pointer-events-none absolute inset-0 grid-haze" aria-hidden />
      <AppHeader />
      <div className="relative z-10 mx-auto w-full max-w-2xl px-5 pb-24 pt-12 sm:px-6">
        <h1 className="font-[family-name:var(--font-display)] text-4xl font-semibold leading-tight tracking-[-0.03em] text-[var(--ink)]">Make videos from the chat app you already use</h1>
        <p className="mt-4 text-lg leading-relaxed text-[var(--ink-muted)]">
          {ON_DEVICE
            ? "Your assistant writes the video, we check it, and you get a link. Open it, and the video is saved in your browser, where you can watch, edit, add a voice and export it. There is no key to paste, and the writing is covered by your chat plan."
            : "Your assistant writes the video. We check it, draw it and save it to your library, where you can keep editing. There is no key to paste, and the writing is covered by your chat plan."}
        </p>

        <div className="mt-8">
          <CopyLine text={url} label="the connector address" />
        </div>
        {ready ? null : (
          <div className="mt-4 rounded-xl border border-[var(--danger-line)] bg-[var(--danger-bg)] px-4 py-3 text-sm leading-relaxed text-[var(--danger-ink)]">
            <p>Chat apps cannot sign people in yet, because Google sign-in is not set up on this server. If you run it, set AUTH_GOOGLE_ID and AUTH_GOOGLE_SECRET, and add this redirect address to your Google OAuth client:</p>
            <code className="mt-2 block break-all">{site}/api/auth/callback/google</code>
          </div>
        )}

        <Section title="Add it">
          <How name="Claude">
            <ol>
              <li>Open Settings, then Connectors, then Add custom connector.</li>
              <li>Paste the address above. Leave the client ID and secret empty.</li>
              <li>Choose Connect and sign in with Google.</li>
            </ol>
          </How>
          <How name="ChatGPT">
            <ol>
              <li>Open Settings and turn on Developer mode.</li>
              <li>Open Connectors and add a custom connector.</li>
              <li>Paste the address above and choose OAuth. No client ID is needed.</li>
              <li>Start a new chat and turn on Now I Get It in the tools menu.</li>
            </ol>
          </How>
          <How name="Claude Code">
            <CopyLine text={`claude mcp add --transport http nowigetit ${url}`} label="the Claude Code command" />
            <p>Then type /mcp in Claude Code to sign in.</p>
          </How>
          <How name="Cursor">
            <p>Add this to .cursor/mcp.json, then choose Connect in the MCP settings.</p>
            <CopyLine text={JSON.stringify({ mcpServers: { nowigetit: { url } } }, null, 2)} label="the Cursor settings" />
          </How>
          <How name="On your own computer, without an account">
            <p>Open the Now I Get It repository in Claude Code or Cursor. It comes with a local server: videos are saved in the videos folder, rendering happens on your machine, and no key is needed.</p>
            <CopyLine text="npm install && npm run mcp" label="the local command" />
          </How>
        </Section>

        <Section title="Then ask">
          <ul className="flex flex-col gap-2.5">
            {ASKS.map((ask) => (
              <li key={ask} className="rounded-2xl rounded-br-md bg-[var(--bg-lift)] px-4 py-2.5 text-[15px] text-[var(--ink)]">
                {ask}
              </li>
            ))}
          </ul>
        </Section>

        {ON_DEVICE ? (
          <Section title="Good to know">
            <p>A link works for a week. Opening it once saves the video on that device for good. If you ask for more changes in the chat, open the link again to get them; undo brings your version back.</p>
          </Section>
        ) : (
          <Section title="Only need part of it?">
            <p>The address above has every current tool. Each part also has its own address, which leaves your assistant more room for the conversation.</p>
            <dl className="flex flex-col gap-4">
              {PARTS.map((p) => (
                <div key={p.path}>
                  <dt className="font-semibold text-[var(--ink)]">{p.name}</dt>
                  <dd className="mt-0.5 text-[15px]">{p.what}</dd>
                  <dd className="mt-1.5">
                    <CopyLine text={url + p.path} label={`the address for ${p.name.toLowerCase()}`} />
                  </dd>
                </div>
              ))}
            </dl>
          </Section>
        )}
      </div>
    </main>
  );
}

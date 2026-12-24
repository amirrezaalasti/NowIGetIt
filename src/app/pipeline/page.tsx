import Link from "next/link";
import { AppHeader } from "@/components/AppHeader";
import { OwnServerOnly } from "@/components/OwnServerNote";
import { PaperPipeline } from "@/components/PaperPipeline";

export default function PipelinePage() {
  return (
    <main className="relative flex flex-1 flex-col overflow-x-clip bg-atmosphere">
      <div className="pointer-events-none absolute inset-0 grid-haze" aria-hidden />
      <AppHeader />
      <div className="relative z-10 flex flex-1 flex-col">
        <OwnServerOnly what="The paper pipeline">
          <p className="border-b border-[var(--line)] bg-[var(--surface)] px-6 py-2.5 text-center text-sm text-[var(--ink-muted)]">
            This page uses the first generator. For a video from a paper, attach the file in Studio instead.{" "}
            <Link href="/" className="text-[var(--accent)] underline underline-offset-4">
              Use the new Studio
            </Link>
          </p>
          <PaperPipeline />
        </OwnServerOnly>
      </div>
    </main>
  );
}

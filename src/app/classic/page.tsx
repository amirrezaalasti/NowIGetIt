import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AppHeader } from "@/components/AppHeader";
import { OwnServerOnly } from "@/components/OwnServerNote";
import { BrandLogo } from "@/components/BrandLogo";
import { Generator } from "@/components/Generator";

export const metadata: Metadata = { title: "Classic generator — Now I Get It" };

export default function ClassicPage() {
  return (
    <main className="relative flex flex-1 flex-col overflow-x-clip bg-atmosphere">
      <div className="pointer-events-none absolute inset-0 grid-haze" aria-hidden />
      <AppHeader />
      <div className="relative z-10 flex flex-1 flex-col">
        <OwnServerOnly what="The first generator">
          <p className="border-b border-[var(--line)] bg-[var(--surface)] px-6 py-2.5 text-center text-sm text-[var(--ink-muted)]">
            This is the first generator. It is slower and costs more, and is kept so older videos still open.{" "}
            <Link href="/" className="text-[var(--accent)] underline underline-offset-4">
              Use the new Studio
            </Link>
          </p>
          <Suspense
            fallback={
              <section className="relative mx-auto flex w-full max-w-3xl flex-1 flex-col items-center justify-center px-6 py-24">
                <BrandLogo size="lg" />
                <p className="mt-6 text-sm text-[var(--ink-muted)]" role="status">
                  Loading…
                </p>
              </section>
            }
          >
            <Generator />
          </Suspense>
        </OwnServerOnly>
      </div>
    </main>
  );
}

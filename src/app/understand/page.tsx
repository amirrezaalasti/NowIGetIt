import { Suspense } from "react";
import { AppHeader } from "@/components/AppHeader";
import { OwnServerOnly } from "@/components/OwnServerNote";
import { Understand } from "@/components/Understand";

export default function UnderstandPage() {
  return (
    <main className="relative flex flex-1 flex-col overflow-x-clip bg-atmosphere">
      <div className="pointer-events-none absolute inset-0 grid-haze" aria-hidden />
      <AppHeader />
      <div className="relative z-10 flex flex-1 flex-col">
        <OwnServerOnly what="Understand">
          <Suspense
            fallback={
              <div className="px-6 py-16 text-sm text-[var(--ink-muted)]">
                Loading…
              </div>
            }
          >
            <Understand />
          </Suspense>
        </OwnServerOnly>
      </div>
    </main>
  );
}

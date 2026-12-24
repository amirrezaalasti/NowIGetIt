import Link from "next/link";
import { ON_DEVICE } from "@/lib/where";

/** For the parts of the first version that need a server which keeps files and renders. */
export function OwnServerOnly({ what, children }: { what: string; children: React.ReactNode }) {
  if (!ON_DEVICE) return children;
  return (
    <section className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center px-6 py-20 text-center">
      <h1 className="font-[family-name:var(--font-display)] text-3xl font-semibold tracking-[-0.02em] text-[var(--ink)]">{what} is not on this site</h1>
      <p className="mt-4 leading-relaxed text-[var(--ink-muted)]">It belongs to the first version of Now I Get It and needs its own server. You can still use it if you run the project on your computer.</p>
      <p className="mt-6">
        <Link href="/" className="text-[var(--accent)] underline underline-offset-4">
          Make a video instead
        </Link>
      </p>
    </section>
  );
}

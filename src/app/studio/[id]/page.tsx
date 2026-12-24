import type { Metadata } from "next";
import { AppHeader } from "@/components/AppHeader";
import { Editor } from "@/components/studio/Editor";

export const metadata: Metadata = { title: "Studio — Now I Get It" };

export default async function StudioPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <main className="flex flex-1 flex-col">
      <AppHeader />
      <Editor key={id} id={id} />
    </main>
  );
}

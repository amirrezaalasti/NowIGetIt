/** Hands a video from a chat app to the browser that opens its link. */
import type { Letter } from "@/lib/letter";
import { readLetter } from "@/lib/mcp/mailbox";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const letter = await readLetter((await params).id);
  const none = { status: 204, headers: { "Cache-Control": "no-store" } };
  if (!letter || letter.rev <= Number(new URL(req.url).searchParams.get("after") ?? 0)) return new Response(null, none);
  const { rev, video, pictures, sources } = letter;
  return Response.json({ rev, video, pictures, sources } satisfies Letter, { headers: { "Cache-Control": "no-store" } });
}

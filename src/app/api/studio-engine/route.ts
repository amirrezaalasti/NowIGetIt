/**
 * The engine's checks, for an API server that has no Node.js of its own (Vercel's
 * Python functions). It reads one document and answers; it stores and sends nothing.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { COMMANDS, type CheckRequest } from "@/studio/engine";

export const runtime = "nodejs";

function trusted(req: Request): boolean {
  const secret = (process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || "").trim();
  if (!secret) return false;
  const want = Buffer.from(createHmac("sha256", secret).update("studio-engine").digest("hex"));
  const got = Buffer.from(req.headers.get("x-studio-engine") ?? "");
  return want.length === got.length && timingSafeEqual(want, got);
}

export async function POST(req: Request) {
  if (!trusted(req)) return Response.json({ message: "Not allowed." }, { status: 401 });
  const { command, request } = (await req.json()) as { command: string; request?: CheckRequest };
  const run = Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : null;
  if (!run) return Response.json({ message: `Unknown command ${command}.` }, { status: 400 });
  try {
    return Response.json(run(request ?? {}));
  } catch (err) {
    return Response.json({ message: err instanceof Error ? err.message : String(err) }, { status: 422 });
  }
}

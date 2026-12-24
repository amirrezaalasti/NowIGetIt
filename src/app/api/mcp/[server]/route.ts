import { handleMcp, isMcpServer, preflight } from "@/lib/mcp/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

async function handle(req: Request, { params }: { params: Promise<{ server: string }> }) {
  const { server } = await params;
  if (!isMcpServer(server)) return Response.json({ error: "There is no such server. Use /api/mcp, or /api/mcp/studio, /sources or /learn." }, { status: 404 });
  return handleMcp(req, server);
}

export { handle as GET, handle as POST, handle as DELETE, preflight as OPTIONS };

import { issuerFrom, oauthCorsHeaders, oauthJson, protectedResourceMetadata } from "@/lib/mcp/oauth";
import { isMcpServer } from "@/lib/mcp/server";

export const dynamic = "force-dynamic";

/** /.well-known/oauth-protected-resource/api/mcp[/studio] describes that exact server. */
export async function GET(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const server = (await params).path[2] ?? "";
  return oauthJson(protectedResourceMetadata(issuerFrom(req), isMcpServer(server) ? server : ""));
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: oauthCorsHeaders() });
}

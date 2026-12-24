import { handleMcp, preflight } from "@/lib/mcp/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const handle = (req: Request) => handleMcp(req, "");

export { handle as GET, handle as POST, handle as DELETE, preflight as OPTIONS };

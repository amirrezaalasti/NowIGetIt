/**
 * The hosted MCP servers. /api/mcp has everything; /api/mcp/studio, /sources
 * and /learn offer one job each, so a chat only carries the tools it needs.
 */
import type { AuthInfo, McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { ON_DEVICE } from "@/lib/where";
import { STUDIO_INSTRUCTIONS } from "@/studio/mcp/tools";
import { registerClassic } from "./classic";
import { connectorToken, mcpCorsHeaders, MCP_SCOPES, publicOriginFrom } from "./config";
import { registerLearn } from "./learn";
import { registerLibrary } from "./library";
import { registerPostedVideos } from "./mailbox";
import { googleAuthConfigured, issuerFrom, mcpResourceUrl, verifyAccessToken } from "./oauth";
import { registerWidgets, secured } from "./shared";
import { registerNotes, registerSlides } from "./sources";
import { runWithMcpUser } from "./user-context";
import { registerVideos } from "./videos";
import type { WIDGETS } from "./widgets";

type Definition = { instructions: string; widgets: Array<keyof typeof WIDGETS>; tools: Array<(server: McpServer, origin: string) => void> };

const SIGNED_IN = "The user is signed in, and everything is saved to their Now I Get It library.";
const SOURCES = "Documents: extract_source reads a file into text to quote or teach from. upload_document makes study slides; poll get_document until it is ready, then use ask_document. Show the figures those tools return.";
const LEARN = "Practice: create_podcast makes a spoken episode, create_quiz a quiz (then grade_quiz), create_interactive a lab with sliders. Give the user learn_url to open them. get_learn_item reloads a pod_, quiz_ or lab_ id.";

const POSTED = `${STUDIO_INSTRUCTIONS}
This site keeps no library. A new video waits a week at its link; when the user opens the link, their browser saves it and they can edit, add a voice and export there. So always give them the link. Later edits here reach their browser when they open it again. To base a video on a document: attach_source, then find_quote.`;

const SERVERS = {
  studio: { instructions: `${STUDIO_INSTRUCTIONS}\n${SIGNED_IN} To base a video on a document: extract_source or list_documents, attach_sources, then find_quote.`, widgets: ["video-player"], tools: [registerVideos, registerNotes] },
  sources: { instructions: `${SOURCES}\n${SIGNED_IN}`, widgets: ["slides-tutor"], tools: [registerNotes, registerSlides] },
  learn: { instructions: `${LEARN}\n${SIGNED_IN}`, widgets: ["podcast-player", "quiz-runner", "interactive-lab"], tools: [registerNotes, registerLearn] },
  classic: {
    instructions: `Works with videos made by the first, Manim-based generator (ids without vid_). Use it to look at, retouch or re-render those. Make new videos with the studio server.\n${SIGNED_IN}`,
    widgets: ["job-progress", "video-player"],
    tools: [registerClassic],
  },
  "": {
    instructions: `${STUDIO_INSTRUCTIONS}\nTo base a video on a document: extract_source or list_documents, attach_sources, then find_quote.\n\n${SOURCES}\n\n${LEARN}\n\nsearch and fetch look through the library.\n${SIGNED_IN}`,
    widgets: ["video-player", "slides-tutor", "podcast-player", "quiz-runner", "interactive-lab"],
    tools: [registerVideos, registerNotes, registerSlides, registerLearn, registerLibrary],
  },
} satisfies Record<string, Definition>;

/** Where nothing is kept on the server, only videos can be passed on. */
const ON_DEVICE_SERVER: Definition = { instructions: POSTED, widgets: [], tools: [registerPostedVideos] };

export type McpServerName = keyof typeof SERVERS;
export const isMcpServer = (name: string): name is McpServerName => Object.hasOwn(SERVERS, name) && (!ON_DEVICE || name === "" || name === "studio");

function withCors(res: Response): Response {
  const headers = new Headers(res.headers);
  mcpCorsHeaders().forEach((value, key) => headers.set(key, value));
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

export const preflight = () => new Response(null, { status: 204, headers: mcpCorsHeaders() });

export async function handleMcp(req: Request, name: McpServerName): Promise<Response> {
  const origin = publicOriginFrom(req);
  const definition: Definition = ON_DEVICE ? ON_DEVICE_SERVER : SERVERS[name];
  const inner = createMcpHandler(
    (plain) => {
      const server = secured(plain);
      registerWidgets(server, definition.widgets);
      for (const register of definition.tools) register(server, origin);
    },
    { serverInfo: { name: name ? `nowigetit-${name}` : "nowigetit", version: "1.0.0" }, instructions: definition.instructions },
  );

  const verify = async (_req: Request, token?: string): Promise<AuthInfo | undefined> => {
    if (!token) return undefined;
    const oauth = await verifyAccessToken(token, mcpResourceUrl(issuerFrom(req), name));
    if (oauth) return { token, clientId: oauth.client_id, scopes: [...MCP_SCOPES], extra: { userId: oauth.sub, email: oauth.email, name: oauth.name } };
    const expected = connectorToken();
    if (expected && token === expected) return { token, clientId: "mcp-connector", scopes: [...MCP_SCOPES], extra: { userId: "mcp-connector", name: "MCP connector" } };
    return undefined;
  };

  const authed = withMcpAuth(
    async (incoming) => {
      const extra = incoming.auth?.extra as { userId?: string; email?: string | null; name?: string | null } | undefined;
      return runWithMcpUser({ id: extra?.userId || "mcp-connector", email: extra?.email ?? null, name: extra?.name ?? "MCP connector" }, () => inner(incoming));
    },
    verify,
    {
      required: googleAuthConfigured() || Boolean(connectorToken()),
      requiredScopes: [...MCP_SCOPES],
      resourceMetadataPath: `/.well-known/oauth-protected-resource${name ? `/api/mcp/${name}` : ""}`,
      // The path above is appended to this.
      resourceUrl: name ? origin : mcpResourceUrl(origin),
    },
  );
  return withCors(await authed(req));
}

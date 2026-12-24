/**
 * Local MCP server for coding agents: videos are folders on this machine, the
 * voice is the system's own, and nothing needs an account or an API key.
 *
 *   node dist/studio/mcp.mjs        (videos go to ./videos, or STUDIO_VIDEOS_DIR)
 */
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { describe, registerStudio, STUDIO_INSTRUCTIONS } from "../mcp/tools";
import { LocalVideos } from "./local";

const videos = new LocalVideos(path.resolve(process.env.STUDIO_VIDEOS_DIR || "videos"));

serveStdio(() => {
  const server = new McpServer({ name: "nowigetit-studio", version: "1.0.0" }, { instructions: `${STUDIO_INSTRUCTIONS}\n\nVideos are folders in ${videos.root}; video.json may also be edited by hand.` });
  registerStudio(server, videos);
  server.registerTool(
    "add_file",
    {
      title: "Add picture or source",
      description: "Copy a file from this machine into a video: a picture for image blocks, or a text to quote in source claims.",
      inputSchema: z.object({ id: z.string(), path: z.string().describe("absolute path"), as: z.string().max(40).optional().describe("id to use in the video") }),
      annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: false },
    },
    async (args) => {
      try {
        const v = await videos.addFile(args.id, args.path, args.as);
        return { content: [{ type: "text" as const, text: `${describe(v)}\nPictures: ${v.pictures.join(", ") || "none"}. Sources: ${v.sources.map((s) => s.id).join(", ") || "none"}.` }] };
      } catch (err) {
        return { isError: true as const, content: [{ type: "text" as const, text: (err as Error).message }] };
      }
    },
  );
  return server;
});

// Starts the local Studio MCP server, building it first if needed.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const server = path.join(root, "dist/studio/mcp.mjs");
if (!existsSync(server) || !existsSync(path.join(root, "public/studio/stage.html"))) {
  // stdout belongs to the MCP protocol, so the build talks on stderr.
  const built = spawnSync(process.execPath, [path.join(root, "scripts/build-studio.mjs")], { cwd: root, stdio: ["ignore", 2, 2] });
  if (built.status) process.exit(built.status);
}
process.env.STUDIO_VIDEOS_DIR ||= path.join(root, "videos");
await import(pathToFileURL(server).href);

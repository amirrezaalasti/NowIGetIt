/** What every hosted tool file needs: results, errors, pictures and widgets. */
import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import type { McpServer } from "@modelcontextprotocol/server";
import { MCP_SCOPES, widgetMeta } from "./config";
import { ApiError, apiBytes } from "./fastapi";
import { resourceResult, WIDGETS } from "./widgets";

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const MAX_EMBED_IMAGE_BYTES = 400_000;
const MAX_EMBED_IMAGES = 4;

export type ImagePart = { type: "image"; data: string; mimeType: string };
export type RegisterTool = McpServer["registerTool"];

/** The same server, with every tool marked as needing the user's sign-in. */
export function secured(server: McpServer): McpServer {
  const registerTool = ((name: string, config: object, handler: (...args: never[]) => unknown) =>
    server.registerTool(name, { ...config, securitySchemes: [{ type: "oauth2", scopes: [...MCP_SCOPES] }] } as never, handler as never)) as RegisterTool;
  return Object.create(server, { registerTool: { value: registerTool } }) as McpServer;
}

export function registerWidgets(server: McpServer, names: Array<keyof typeof WIDGETS>) {
  for (const name of names) {
    const widget = WIDGETS[name];
    server.registerResource(widget.name, widget.uri, { title: widget.title, description: widget.title, mimeType: "text/html;profile=mcp-app" }, async () => resourceResult(widget.uri, widget.html));
  }
}

export function errorText(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  const quota = err instanceof ApiError && (err.status === 402 || (err.code && err.code.includes("LIMIT")));
  return quota ? `Monthly limit reached: ${message}. Tell the user their Now I Get It generation or token quota is used up.` : message;
}

export function fail(err: unknown) {
  return { isError: true as const, content: [{ type: "text" as const, text: errorText(err) }] };
}

/**
 * `structuredContent` carries the full payload. The text block is the fallback for
 * hosts that ignore structured output, so pass `textData` to put a digest there
 * rather than a second copy of everything.
 */
export function ok(
  data: Record<string, unknown>,
  widgetUri?: string,
  textExtra?: string,
  images?: ImagePart[],
  textData?: Record<string, unknown>,
) {
  const body = JSON.stringify(textData ?? data);
  const text = textExtra ? `${textExtra}\n\n${body}` : body;
  return {
    structuredContent: data,
    content: [
      { type: "text" as const, text },
      ...(images || []),
    ],
    _meta: widgetUri ? widgetMeta(widgetUri) : undefined,
  };
}

export async function embedImage(
  origin: string,
  path: string | null | undefined,
): Promise<ImagePart | null> {
  if (!path) return null;
  try {
    const { bytes, mimeType } = await apiBytes(origin, path);
    if (!mimeType.startsWith("image/") || bytes.byteLength === 0) return null;
    if (bytes.byteLength > MAX_EMBED_IMAGE_BYTES) return null;
    return {
      type: "image",
      data: bytes.toString("base64"),
      mimeType,
    };
  } catch {
    return null;
  }
}

export async function embedImages(
  origin: string,
  paths: Array<string | null | undefined>,
): Promise<ImagePart[]> {
  const out: ImagePart[] = [];
  for (const path of paths) {
    if (out.length >= MAX_EMBED_IMAGES) break;
    const part = await embedImage(origin, path);
    if (part) out.push(part);
  }
  return out;
}

const PRIVATE = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]] as const) PRIVATE.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [["::", 127], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]] as const) PRIVATE.addSubnet(net, bits, "ipv6");
const isPrivate = (address: string) => {
  const plain = address.replace(/^::ffff:(?=\d+\.)/i, "");
  return PRIVATE.check(plain, isIP(plain) === 6 ? "ipv6" : "ipv4");
};

/** Downloads a public file. Addresses inside our own network are refused at every redirect. */
export async function download(url: string, limit = MAX_UPLOAD_BYTES): Promise<{ bytes: Uint8Array<ArrayBuffer>; name: string }> {
  let next = new URL(url);
  for (let hop = 0; hop < 5; hop += 1) {
    if (next.protocol !== "https:" && next.protocol !== "http:") throw new Error("Only web links can be downloaded.");
    const host = next.hostname.replace(/^\[|\]$/g, "");
    const found = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);
    if (!found.length) throw new Error(`Could not find ${host}.`);
    if (found.some((x) => isPrivate(x.address))) throw new Error("That link points inside a private network.");
    const res = await fetch(next, { cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(60_000) });
    const to = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && to) {
      next = new URL(to, next);
      continue;
    }
    if (!res.ok || !res.body) throw new Error(`Could not download file (${res.status}).`);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > limit) throw new Error(`File is larger than ${Math.round(limit / 1024 / 1024)} MB. Upload it on the website instead.`);
      chunks.push(chunk);
    }
    const bytes = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, at);
      at += chunk.byteLength;
    }
    return { bytes, name: decodeURIComponent(next.pathname.split("/").pop() || "") };
  }
  throw new Error("That link redirects too many times.");
}

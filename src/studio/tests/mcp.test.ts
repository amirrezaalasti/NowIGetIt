/** Talks to the built local server the way a coding agent does. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import everyday from "../examples/everyday.json";

type Reply = { result?: { content: Array<{ type: string; text?: string; data?: string }>; isError?: boolean; tools?: Array<{ name: string }>; instructions?: string }; error?: { message: string } };
let home = "";
let child: ReturnType<typeof spawn>;
let n = 0;
const waiting = new Map<number, (r: Reply) => void>();

const send = (method: string, params: object) =>
  new Promise<Reply>((resolve) => {
    waiting.set(++n, resolve);
    child.stdin!.write(`${JSON.stringify({ jsonrpc: "2.0", id: n, method, params })}\n`);
  });
const call = async (name: string, args: object) => {
  const r = await send("tools/call", { name, arguments: args });
  assert.ok(r.result, r.error?.message);
  return { ...r.result, text: r.result.content.map((c) => c.text ?? "").join("\n") };
};

before(async () => {
  home = await mkdtemp(path.join(os.tmpdir(), "studio-"));
  child = spawn(process.execPath, [path.resolve("dist/studio/mcp.mjs")], { env: { ...process.env, STUDIO_VIDEOS_DIR: home }, stdio: ["pipe", "pipe", "inherit"] });
  let buffer = "";
  child.stdout!.on("data", (d: Buffer) => {
    buffer += d;
    const lines = buffer.split("\n");
    buffer = lines.pop()!;
    for (const l of lines) if (l.trim()) {
      const m = JSON.parse(l) as Reply & { id: number };
      waiting.get(m.id)?.(m);
    }
  });
  const hello = await send("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  assert.match(hello.result!.instructions!, /studio_guide/);
  child.stdin!.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
});
after(async () => {
  child.kill();
  await rm(home, { recursive: true, force: true });
});

test("an agent can make, fix, preview and render a video", { timeout: 60_000 }, async () => {
  const { result } = await send("tools/list", {});
  assert.deepEqual(result!.tools!.map((t) => t.name).sort(), ["add_file", "confirm_facts", "create_video", "edit_video", "find_quote", "get_video", "list_videos", "preview_video", "render_video", "studio_guide", "voice_video"]);
  assert.ok(JSON.stringify(result!.tools).length < 14_000, "tool list is sent in every conversation");

  const short = { ...everyday, scenes: everyday.scenes.slice(0, 2).map((s) => ({ ...s, claims: s.claims?.map((c) => ({ ...c, confirmed: true })) })) };
  const made = await call("create_video", { video: short });
  assert.match(made.text, /Video why-bread-rises/);
  assert.match(made.text, /Needs a person to say it is true:\n- eat\/c1/, "a model may not confirm its own facts");

  const bad = await call("edit_video", { id: "why-bread-rises", ops: [{ op: "say", scene: "nope", beat: "b1", say: "x" }] });
  assert.ok(bad.isError && /scenes are hook, eat/.test(bad.text));
  const sneaky = await call("edit_video", { id: "why-bread-rises", ops: [{ op: "confirm_claim", scene: "eat", claim: "c1", confirmed: true }] });
  assert.ok(sneaky.isError);

  await writeFile(path.join(home, "notes.md"), "Yeast is a fungus. It turns sugar into carbon dioxide gas and alcohol. Bread was first baked long ago.");
  await call("add_file", { id: "why-bread-rises", path: path.join(home, "notes.md") });
  const quote = await call("find_quote", { id: "why-bread-rises", source: "notes", about: "sugar becomes carbon dioxide" });
  assert.match(quote.text, /It turns sugar into carbon dioxide gas and alcohol\./);
  const cited = await call("edit_video", { id: "why-bread-rises", ops: [{ op: "put_claim", scene: "eat", claim: { id: "c1", kind: "source", text: "Yeast makes gas", source: "notes", quote: "turns sugar into carbon dioxide gas" } }, { op: "set_meta", meta: { theme: "storybook" } }] });
  assert.match(cited.text, /1 fact checked automatically/);

  const look = await call("preview_video", { id: "why-bread-rises", scenes: ["eat"] });
  assert.equal(look.content.filter((c) => c.type === "image").length, 3);
  assert.match(look.text, /Everything fits/);

  const done = await call("render_video", { id: "why-bread-rises", resolution: "480p" });
  assert.match(done.text, /Video file: .*final\.mp4/);
  assert.ok((await readFile(path.join(home, "why-bread-rises", "final.mp4"))).length > 50_000);
  const after = await call("edit_video", { id: "why-bread-rises", ops: [{ op: "set_scene", scene: "hook", title: "Why does dough grow?" }] });
  assert.match(after.text, /older than your last edit/);
});

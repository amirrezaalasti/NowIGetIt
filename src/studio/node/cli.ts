/**
 * Command line for the video engine. Reads one JSON request on stdin and writes
 * JSON lines on stdout; the API server and scripts both use it.
 *
 *   node dist/studio/cli.mjs validate|edit|inspect|stills|render|catalog < request.json
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { check, COMMANDS, type CheckRequest } from "../engine";
import type { VideoSpec } from "../spec";
import { inspect, render, stills, type Resolution, type VoiceFiles } from "./render";

type Request = Omit<CheckRequest, "voice"> & {
  voice?: VoiceFiles;
  out?: string;
  cache?: string;
  resolution?: Resolution;
  scenes?: string[];
  at?: number[];
  perBeat?: boolean;
  format?: "png" | "jpeg";
};

const emit = (event: string, data: object) => process.stdout.write(`${JSON.stringify({ event, ...data })}\n`);

async function stdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

function mustBeValid(r: Request): VideoSpec {
  const report = check(r);
  if (!report.ok || !report.spec) {
    const errors = report.issues.filter((i) => i.level === "error");
    throw new Error(`The video has ${errors.length} error(s): ${errors.slice(0, 3).map((e) => [e.scene, e.block, e.message].filter(Boolean).join(" / ")).join("; ")}`);
  }
  return report.spec;
}

async function main() {
  const command = process.argv[2];
  if (command === "catalog") return emit("result", COMMANDS.catalog({ types: process.argv.slice(3) }));
  const request = JSON.parse(await stdin()) as Request;
  switch (command) {
    case "validate":
    case "edit":
      return emit("result", COMMANDS[command](request));
    case "stills": {
      const out = path.resolve(request.out ?? "stills");
      await mkdir(out, { recursive: true });
      const made = await stills({ spec: mustBeValid(request), voice: request.voice, assets: request.assets }, request);
      const files = await Promise.all(
        made.stills.map(async (still, i) => {
          const file = path.join(out, `${String(i + 1).padStart(2, "0")}-${still.scene}${still.beat ? `-${still.beat}` : ""}.${request.format === "jpeg" ? "jpg" : "png"}`);
          await writeFile(file, still.image);
          return { scene: still.scene, beat: still.beat, t: still.t, file };
        }),
      );
      return emit("result", { stills: files, layout: made.layout });
    }
    case "inspect":
      return emit("result", { layout: await inspect({ spec: mustBeValid(request), voice: request.voice, assets: request.assets }) });
    case "render": {
      const result = await render({ spec: mustBeValid(request), voice: request.voice, assets: request.assets }, path.resolve(request.out ?? "."), {
        resolution: request.resolution,
        cache: request.cache,
        onProgress: (p) => emit("progress", p),
      });
      return emit("result", result);
    }
    default:
      throw new Error("usage: cli.mjs validate|edit|inspect|stills|render|catalog");
  }
}

main().catch((err: Error) => {
  emit("error", { message: err.message });
  process.exitCode = 1;
});

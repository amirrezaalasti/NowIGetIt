/** Makes the video file in the viewer's own browser. Nothing is uploaded and no server draws. */
import { signed, type Resolution, type StudioVideo } from "@/lib/studio";
import type { VideoSpec } from "@/studio/spec";

export type MadeFile = { video: Blob; poster: Blob; captions: string; seconds: number };
type FromStage = { studio?: true; kind?: string; done?: number; total?: number; message?: string } & Partial<MadeFile>;

const SIZE: Record<VideoSpec["aspect"], [number, number]> = { "16:9": [1920, 1080], "9:16": [1080, 1920], "1:1": [1080, 1080] };

export const canExportHere = () => typeof window !== "undefined" && "VideoEncoder" in window;

export async function makeOnDevice(video: StudioVideo, { resolution, withVoice, onProgress, signal }: { resolution: Resolution; withVoice: boolean; onProgress: (done: number, total: number) => void; signal: AbortSignal }): Promise<MadeFile> {
  const { spec } = video;
  if (!spec) throw new Error("This video has no draft yet.");
  if (!canExportHere()) throw new Error("This browser cannot make video files. Use a current Chrome, Edge, Safari or Firefox.");
  const each = async (from: Array<[string, string]>) => Object.fromEntries(await Promise.all(from.map(async ([k, url]) => [k, await signed(url)] as const)));
  const lines = withVoice ? Object.entries(video.voice.lines) : [];
  const [audio, assets] = await Promise.all([each(lines.map(([k, l]) => [k, l.url])), each(Object.entries(video.pictures))]);
  signal.throwIfAborted();

  const frame = document.createElement("iframe");
  const [w, h] = SIZE[spec.aspect];
  frame.src = "/studio/stage.html";
  frame.title = "Making the video";
  frame.tabIndex = -1;
  frame.setAttribute("aria-hidden", "true");
  // Full size but unseen: what is drawn here is exactly what the file shows.
  frame.style.cssText = `position:fixed;left:0;top:0;width:${w}px;height:${h}px;border:0;opacity:0;pointer-events:none;z-index:-1`;
  try {
    return await new Promise<MadeFile>((resolve, reject) => {
      const send = (m: object) => frame.contentWindow?.postMessage({ studio: true, ...m }, location.origin);
      const listen = (e: MessageEvent<FromStage>) => {
        if (e.source !== frame.contentWindow || e.origin !== location.origin || !e.data?.studio) return;
        const m = e.data;
        if (m.kind === "ready") send({ kind: "load", spec, voice: Object.fromEntries(lines.map(([k, l]) => [k, l.seconds])), audio, assets, t: 0 });
        else if (m.kind === "loaded") send({ kind: "export", height: Number.parseInt(resolution, 10) });
        else if (m.kind === "export-progress") onProgress(m.done ?? 0, m.total ?? 1);
        else if (m.kind === "exported") resolve({ video: m.video!, poster: m.poster!, captions: m.captions ?? "", seconds: m.seconds ?? 0 });
        else if (m.kind === "error" || m.kind === "export-failed") reject(new Error(m.message || "The video could not be made."));
        else return;
        if (m.kind === "exported" || m.kind === "error" || m.kind === "export-failed") removeEventListener("message", listen);
      };
      addEventListener("message", listen);
      signal.addEventListener("abort", () => (removeEventListener("message", listen), reject(signal.reason)), { once: true });
      document.body.append(frame);
    });
  } finally {
    // Taking the frame away also stops whatever it was still drawing.
    frame.remove();
  }
}

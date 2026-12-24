/** Studio projects kept by a server: /api/studio, one JSON state per video. */
import { apiBasePath, getApiToken } from "@/lib/api";
import { StudioError, type StudioClient, type StudioListItem, type StudioOptions, type StudioVideo } from "@/lib/studio-types";

/** One request to the Studio API. Anything but success becomes an error people can read. */
export async function request(path: string, init: RequestInit = {}): Promise<Response> {
  const token = await getApiToken();
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (typeof init.body === "string") headers.set("Content-Type", "application/json");
  let res: Response;
  try {
    res = await fetch(`${apiBasePath()}/api/studio${path}`, { ...init, headers, cache: "no-store" });
  } catch {
    if (init.signal?.aborted) throw init.signal.reason;
    throw new StudioError("The server cannot be reached. Check your connection and try again.", 0);
  }
  if (res.ok) return res;
  const text = await res.text();
  let message = "";
  try {
    const detail = (JSON.parse(text) as { detail?: unknown }).detail;
    if (typeof detail === "string") message = detail;
    else if (detail && typeof detail === "object" && "message" in detail) message = String(detail.message);
  } catch {
    /* not JSON */
  }
  throw new StudioError(message || `Something went wrong (${res.status}). Try again.`, res.status);
}
const send = async <T,>(path: string, init?: RequestInit) => (await (await request(path, init)).json()) as T;
const post = <T,>(path: string, body: unknown = {}) => send<T>(path, { method: "POST", body: JSON.stringify(body) });
const at = (id: string, rest = "") => `/${encodeURIComponent(id)}${rest}`;

export const onServer: StudioClient = {
  list: () => send<{ videos: StudioListItem[] }>("").then((r) => r.videos),
  options: () => send<StudioOptions>("/options"),
  draft: (brief) => post<StudioVideo>("", brief),
  open: (video) => post<StudioVideo>("/import", { video }),
  get: (id) => send<StudioVideo>(at(id)),
  retry: (id) => post<StudioVideo>(at(id, "/retry")),
  edit: (id, ops, rev) => post<StudioVideo>(at(id, "/edit"), { ops, rev }),
  undo: (id) => post<StudioVideo>(at(id, "/undo")),
  change: (id, instruction, scene) => post<StudioVideo>(at(id, "/change"), { instruction, scene }),
  voice: (id, voice) => post<StudioVideo>(at(id, "/voice"), { voice }),
  render: (id, resolution, withVoice) => post<StudioVideo>(at(id, "/render"), { resolution, with_voice: withVoice }),
  stop: (id) => post<{ ok: boolean }>(at(id, "/stop")),
  addPicture: async (id, file) => {
    const form = new FormData();
    form.append("file", await smaller(file));
    return send<StudioVideo & { added: string }>(at(id, "/pictures"), { method: "POST", body: form });
  },
};

/** Phone photos are far larger than a video shows, and servers refuse big uploads. */
export async function smaller(file: File): Promise<File> {
  if (file.size < 3_000_000 || !/^image\/(png|jpeg|webp)$/.test(file.type)) return file;
  const photo = await createImageBitmap(file);
  const scale = Math.min(1, 2400 / Math.max(photo.width, photo.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(photo.width * scale);
  canvas.height = Math.round(photo.height * scale);
  canvas.getContext("2d")!.drawImage(photo, 0, 0, canvas.width, canvas.height);
  photo.close();
  // WebP keeps transparent parts; a browser that cannot write it answers with PNG.
  const type = file.type === "image/jpeg" ? "image/jpeg" : "image/webp";
  const made = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.88));
  return made && made.size < file.size ? new File([made], file.name, { type: made.type }) : file;
}

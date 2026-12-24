/**
 * Studio projects kept in this browser. Checks, edits, undo and drawing happen
 * here. A server is asked only to write, to change in words and to speak, and it
 * keeps nothing.
 */
import { ensureApiToken } from "@/lib/api";
import { all, drop, filesOf, keep, one, put, within, type FileRow } from "@/lib/device-db";
import type { Letter } from "@/lib/letter";
import { request, smaller } from "@/lib/studio-server";
import { StudioError, type ChatLine, type DraftBrief, type StudioClient, type StudioOptions, type StudioVideo, type Work } from "@/lib/studio-types";
import type { VideoSpec } from "@/studio/spec";
import type { Report } from "@/studio/validate";
import { matchVoice } from "@/studio/voices";

type Usage = Required<StudioVideo["usage"]>;
export type Source = { id: string; title: string; filename: string; text: string; at: number };
type Saved = {
  id: string;
  title: string;
  brief: Partial<DraftBrief>;
  created: number;
  updated: number;
  rev: number;
  spec: VideoSpec | null;
  history: Array<{ spec: VideoSpec; note: string }>;
  chat: ChatLine[];
  usage: Usage;
  sources: Record<string, { title: string; text: string }>;
  error: string | null;
  /** The last version a chat app sent. */
  letter?: number;
};

const HISTORY = 30;
const MAX_PICTURE = 10 * 1024 * 1024;
const MAX_PICTURES = 40;
const NO_USAGE: Usage = { calls: 0, tokens_in: 0, tokens_out: 0, spoken_characters: 0 };
const BUSY = "This video is already being worked on. Wait for that to finish, or stop it.";
const CUT_OFF = "The page was closed before the draft was ready. Try again, and keep the page open until it is.";

const engine = () => import("@/studio/engine");
const line = (role: ChatLine["role"], text: string): ChatLine => ({ role, text: text.slice(0, 2000), at: new Date().toISOString() });
const textOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

// Links to stored files. Made once each, so a picture does not reload with every edit.
const links = new Map<string, string>();
function linkTo(f: FileRow): string {
  const key = `${f.video}/${f.name}/${f.at}`;
  const have = links.get(key);
  if (have) return have;
  const made = URL.createObjectURL(f.blob);
  links.set(key, made);
  return made;
}

/** Changes one project in a single step. `change` must not wait for anything. */
const modify = (id: string, change: (v: Saved, files: FileRow[]) => Saved) =>
  within<Saved>(["videos", "files"], "readwrite", (store, give, stop) => {
    store("videos").get(id).onsuccess = (found) => {
      const v = (found.target as IDBRequest<Saved | undefined>).result;
      if (!v) return stop(new StudioError("This video is not on this device.", 404));
      store("files").getAll(filesOf(id)).onsuccess = (e) => {
        try {
          const next = change(v, (e.target as IDBRequest<FileRow[]>).result);
          store("videos").put(next);
          give(next);
        } catch (why) {
          stop(why);
        }
      };
    };
  });

const saved = (v: Saved, spec: VideoSpec, note: string): Saved => ({
  ...v,
  spec,
  title: spec.title,
  rev: v.rev + 1,
  updated: Date.now(),
  error: null,
  history: v.spec ? [...v.history, { spec: v.spec, note }].slice(-HISTORY) : v.history,
});

const named = (files: FileRow[], folder: string) => files.filter((f) => f.name.startsWith(`${folder}/`)).map((f) => [f.name.slice(folder.length + 1), f] as const);

/** What the checks may use: recorded lengths, pictures and the words of the sources. */
function known(v: Saved, files: FileRow[], spec = v.spec) {
  const recordings = Object.fromEntries(named(files, "voice").map(([name, f]) => [name, { path: f.name, seconds: f.seconds!, text: f.text!, voice: f.voice! }]));
  const heard = spec ? matchVoice(spec, recordings) : { voice: {}, missing: [], needed: 0 };
  return {
    heard,
    assets: Object.fromEntries(named(files, "pictures").map(([name, f]) => [name, f.name])),
    sources: Object.fromEntries(Object.entries(v.sources).map(([id, s]) => [id, s.text])),
  };
}

function refuse(report: Report): never {
  throw new StudioError(report.issues.filter((i) => i.level === "error").slice(0, 3).map((i) => i.message).join("; ") || "This is not a video document.", 422);
}

// Work in progress -----------------------------------------------------------

const working = new Map<string, { work: Work; stop: AbortController }>();
const lock = (id: string) => `studio:${id}`;
/** Locks this tab holds; they are let go a moment after the work is done. */
const ours = new Map<string, number>();
const elsewhere = async (id: string) => !ours.get(id) && Boolean((await navigator.locks?.query())?.held?.some((l) => l.name === lock(id)));

/** One piece of work per video at a time, in all open tabs together. */
async function start(id: string, work: Work, job: (signal: AbortSignal, tell: (w: Partial<Work>) => void) => Promise<void>) {
  if (working.has(id) || (await elsewhere(id))) throw new StudioError(BUSY, 409);
  const stop = new AbortController();
  const entry = { work, stop };
  working.set(id, entry);
  const run = async () => {
    try {
      await modify(id, (v) => ({ ...v, error: null }));
      await job(stop.signal, (w) => (entry.work = { ...entry.work, ...w }));
    } catch (e) {
      const says = work.kind === "write" || work.kind === "change";
      if (!stop.signal.aborted) await modify(id, (v) => ({ ...v, error: textOf(e), chat: says ? [...v.chat, line("assistant", textOf(e))] : v.chat })).catch(() => undefined);
      else await modify(id, (v) => ({ ...v, error: v.spec ? null : "Stopped." })).catch(() => undefined);
    } finally {
      working.delete(id);
    }
  };
  ours.set(id, (ours.get(id) ?? 0) + 1);
  void (navigator.locks ? navigator.locks.request(lock(id), run) : run()).finally(() => ours.set(id, ours.get(id)! - 1));
}

type Written = { video: VideoSpec; reply: string };

/** Asks the server's writer, which answers line by line. */
async function ask(id: string, path: string, body: object, signal: AbortSignal, tell: (w: Partial<Work>) => void): Promise<Written> {
  const res = await request(path, { method: "POST", body: JSON.stringify(body), signal });
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "";
  let last: (Partial<Written> & { error?: string; usage?: Partial<Usage> }) | undefined;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      const lines = (rest + (value ?? "")).split("\n");
      rest = done ? "" : lines.pop()!;
      for (const l of lines.filter((x) => x.trim())) {
        const said = JSON.parse(l) as { tell?: string } & NonNullable<typeof last>;
        if (said.tell) tell({ message: said.tell });
        else last = said;
      }
      if (done) break;
    }
  } catch (e) {
    if (signal.aborted) throw signal.reason;
    throw new Error("The connection was lost before the answer was complete. Try again.", { cause: e });
  }
  const used = last?.usage;
  if (used) await modify(id, (v) => ({ ...v, usage: { ...v.usage, calls: v.usage.calls + (used.calls ?? 0), tokens_in: v.usage.tokens_in + (used.tokens_in ?? 0), tokens_out: v.usage.tokens_out + (used.tokens_out ?? 0) } }));
  if (last?.error) throw new Error(last.error);
  if (!last?.video) throw new Error("The answer was cut off. Try again.");
  return { video: last.video, reply: last.reply ?? "Done." };
}

const sent = (v: Saved) => Object.entries(v.sources).map(([id, s]) => ({ id, title: s.title, text: s.text }));

const write = (id: string) =>
  start(id, { kind: "write", message: "Writing the scenes" }, async (signal, tell) => {
    const v = (await one<Saved>("videos", id))!;
    const made = await ask(id, "/device/write", { ...v.brief, source_ids: undefined, sources: sent(v) }, signal, tell);
    await modify(id, (now) => ({ ...saved(now, made.video, "First draft"), chat: [...now.chat, line("assistant", made.reply)] }));
  });

// Files ----------------------------------------------------------------------

const newId = () => `vid_${crypto.randomUUID().replaceAll("-", "")}`;

async function create(id: string, fields: Partial<Saved>, files: FileRow[] = []): Promise<{ id: string }> {
  const now = Date.now();
  const v: Saved = { id, title: "Untitled", brief: {}, created: now, updated: now, rev: 0, spec: null, history: [], chat: [], usage: NO_USAGE, sources: {}, error: null, ...fields };
  await within<void>(["videos", "files"], "readwrite", (store) => {
    store("videos").put(v);
    for (const f of files) store("files").put(f);
  });
  keep();
  return { id };
}

const asUrl = (blob: Blob) =>
  new Promise<string>((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result as string);
    reader.onerror = () => fail(reader.error);
    reader.readAsDataURL(blob);
  });
const fromUrl = async (url: string) => {
  if (!url.startsWith("data:")) throw new Error("This file is damaged.");
  return (await fetch(url)).blob();
};

type Copy = { nowigetit: 1; video: Saved; files: Array<Omit<FileRow, "blob" | "video"> & { data: string }> };

/** Everything about a video in one file, to keep, to move to another device or to pass on. */
export async function copyOf(id: string): Promise<{ name: string; file: Blob }> {
  const video = await one<Saved>("videos", id);
  if (!video) throw new StudioError("This video is not on this device.", 404);
  const files = await within<FileRow[]>(["files"], "readonly", (s, give) => (s("files").getAll(filesOf(id)).onsuccess = (e) => give((e.target as IDBRequest<FileRow[]>).result)));
  const copy: Copy = { nowigetit: 1, video: { ...video, history: [] }, files: await Promise.all(files.map(async ({ name, at, seconds, text, voice, blob }) => ({ name, at, seconds, text, voice, data: await asUrl(blob) }))) };
  return { name: `${fileName(video.title)}.nowigetit.json`, file: new Blob([JSON.stringify(copy)], { type: "application/json" }) };
}
export const fileName = (title: string) => title.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").toLowerCase() || "video";

export async function remove(id: string) {
  working.get(id)?.stop.abort();
  await within<void>(["videos", "files"], "readwrite", (store) => {
    store("videos").delete(id);
    store("files").delete(filesOf(id));
  });
  for (const [key, url] of links) {
    if (!key.startsWith(`${id}/`)) continue;
    URL.revokeObjectURL(url);
    links.delete(key);
  }
}

/** The picture shown in the list of videos. */
export const setPoster = (id: string, blob: Blob) => put("files", { video: id, name: "poster", blob, at: Date.now() } satisfies FileRow);

export async function addSource(name: string, bytes: Uint8Array): Promise<Source> {
  const { readFile } = await import("@/lib/read-file");
  const made: Source = { id: `src_${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`, filename: name, at: Date.now(), ...(await readFile(name, bytes)) };
  await put("sources", made);
  return made;
}
export const sources = async () => (await all<Source>("sources")).sort((a, b) => b.at - a.at);
export const dropSource = (id: string) => drop("sources", id);
export const sourceTexts = async (ids: string[]) => {
  const have = new Map((await sources()).map((s) => [s.id, s]));
  return ids.map((id) => {
    const s = have.get(id);
    if (!s) throw new StudioError("One of the attached files is no longer on this device. Attach it again.", 400);
    return s;
  });
};

// Videos from a chat app -----------------------------------------------------

const asked = new Map<string, number>();

/** Takes what a chat app has left for this video, if it is newer than what we have. */
async function collect(id: string, have?: number): Promise<boolean> {
  if (Date.now() - (asked.get(id) ?? 0) < 4000) return false;
  asked.set(id, Date.now());
  const res = await fetch(`/api/mailbox/${encodeURIComponent(id)}?after=${have ?? 0}`, { cache: "no-store" }).catch(() => null);
  if (res?.status !== 200) return false;
  const letter = (await res.json()) as Letter;
  const { check } = await engine();
  const spec = check({ spec: letter.video }).spec;
  if (!spec) return false;
  const files = await Promise.all(Object.entries(letter.pictures).map(async ([name, data], n): Promise<FileRow> => ({ video: id, name: `pictures/${name}`, blob: await fromUrl(data), at: Date.now() + n })));
  const news = { letter: letter.rev, sources: letter.sources };
  if (have === undefined) await create(id, { ...news, title: spec.title, rev: 1, spec, chat: [line("assistant", "This came from your chat app. Now it is saved here, on this device.")] }, files);
  else {
    await within<void>(["files"], "readwrite", (store) => files.forEach((f) => store("files").put(f)));
    await modify(id, (v) => ({ ...saved(v, spec, "From the chat app"), ...news, sources: { ...v.sources, ...letter.sources }, chat: [...v.chat, line("assistant", "Your chat app sent a new version. Undo brings the old one back.")] }));
  }
  return true;
}

// The pages' view ------------------------------------------------------------

async function show(id: string): Promise<StudioVideo> {
  const { check } = await engine();
  const [v, files] = await within<[Saved | undefined, FileRow[]]>(["videos", "files"], "readonly", (store, give) => {
    store("videos").get(id).onsuccess = (found) => {
      store("files").getAll(filesOf(id)).onsuccess = (e) => give([(found.target as IDBRequest<Saved | undefined>).result, (e.target as IDBRequest<FileRow[]>).result]);
    };
  });
  if (!v) throw new StudioError("This video is not on this device.", 404);
  const { heard, assets, sources: texts } = known(v, files);
  const report = v.spec ? check({ spec: v.spec, voice: heard.voice, assets, sources: texts }) : null;
  const byName = new Map(files.map((f) => [f.name, f]));
  const work = working.get(id)?.work ?? ((await elsewhere(id)) ? { kind: v.spec ? "change" : "write", message: "Being worked on in another tab" } : null);
  return {
    id,
    title: v.title,
    prompt: v.brief.prompt ?? "",
    rev: v.rev,
    work,
    on_device: true,
    error: work ? null : (v.error ?? (v.spec ? null : CUT_OFF)),
    chat: v.chat,
    can_undo: v.history.length > 0,
    usage: v.usage,
    pictures: Object.fromEntries(named(files, "pictures").map(([name, f]) => [name, linkTo(f)])),
    spec: report?.spec ?? v.spec,
    report,
    voice: {
      name: v.spec?.voice ?? "",
      needed: heard.needed,
      recorded: Object.keys(heard.voice).length,
      missing_characters: [...new Set(heard.missing.map((m) => m.text))].reduce((n, t) => n + t.length, 0),
      lines: Object.fromEntries(Object.entries(heard.voice).map(([k, r]) => [k, { seconds: r.seconds, url: linkTo(byName.get(r.path)!) }])),
    },
    render: { state: "none" },
  };
}

const SIGNED_OUT: StudioOptions = { voices: [], languages: [], can_write: false, can_speak: false, default_voice: "", signed_out: true };
let offered: Promise<StudioOptions> | null = null;

export const onDevice: StudioClient = {
  async list() {
    const [videos, posters] = await Promise.all([all<Saved>("videos"), within<FileRow[]>(["files"], "readonly", (s, give) => {
      const found: FileRow[] = [];
      s("files").openCursor().onsuccess = (e) => {
        const at = (e.target as IDBRequest<IDBCursorWithValue | null>).result;
        if (!at) return give(found);
        if ((at.value as FileRow).name === "poster") found.push(at.value as FileRow);
        at.continue();
      };
    })]);
    const poster = new Map(posters.map((f) => [f.video, linkTo(f)]));
    return videos
      .sort((a, b) => b.updated - a.updated)
      .map((v) => ({ id: v.id, title: v.title, updated_at: new Date(v.updated).toISOString(), theme: v.spec?.theme ?? null, level: v.spec?.level ?? null, scenes: v.spec?.scenes.length ?? 0, status: working.has(v.id) ? "working" : "draft", poster: poster.get(v.id) ?? null }));
  },

  options() {
    offered ??= ensureApiToken()
      .then(async (token) => (token ? ((await (await request("/options")).json()) as StudioOptions) : SIGNED_OUT))
      .catch((e) => {
        offered = null;
        throw e;
      });
    return offered;
  },

  async draft(brief) {
    const texts = await sourceTexts(brief.source_ids);
    const { id } = await create(newId(), {
      title: brief.prompt.slice(0, 80) || texts[0]?.title || "Untitled",
      brief,
      sources: Object.fromEntries(texts.map((s) => [s.id, { title: s.title, text: s.text }])),
      chat: [line("user", brief.prompt || "Make a video from my file.")],
    });
    await write(id);
    return { id };
  },

  async open(video) {
    const given = video as Partial<Copy> & Record<string, unknown>;
    const { check, COMMANDS } = await engine();
    if (given.nowigetit === 1 && given.video) {
      const { video: v, files = [] } = given as Copy;
      const id = newId();
      const spec = v.spec && (check({ spec: v.spec }).spec ?? refuse(check({ spec: v.spec })));
      const rows = await Promise.all(files.map(async ({ data, ...f }): Promise<FileRow> => ({ ...f, video: id, blob: await fromUrl(data) })));
      return create(id, { ...v, id, spec, updated: Date.now(), history: [], letter: undefined }, rows);
    }
    const report = COMMANDS.validate({ spec: video, byModel: true }) as Report;
    if (!report.spec) return refuse(report);
    return create(newId(), { title: report.spec.title, spec: report.spec, rev: 1 });
  },

  async get(id) {
    const v = await one<Saved>("videos", id);
    if (!v) await collect(id);
    else if (v.letter && !working.has(id)) await collect(id, v.letter);
    return show(id);
  },

  async retry(id) {
    await write(id);
    return show(id);
  },

  async edit(id, ops, rev) {
    const { edit } = await engine();
    await modify(id, (v, files) => {
      if (!v.spec) throw new StudioError("This video has no draft yet.", 400);
      if (rev !== undefined && rev !== v.rev) throw new StudioError("This video changed in another tab. Here is the latest version; make your change again.", 409);
      if (["write", "change"].includes(working.get(id)?.work.kind ?? "")) throw new StudioError("The video is being rewritten. Wait for that to finish.", 409);
      const { heard, ...rest } = known(v, files);
      const report = edit({ spec: v.spec, ops, voice: heard.voice, ...rest });
      return saved(v, report.spec ?? refuse(report), "Edit");
    });
    return show(id);
  },

  async undo(id) {
    await modify(id, (v) => {
      const last = v.history.at(-1);
      if (!last) throw new StudioError("There is nothing to undo.", 400);
      return { ...v, spec: last.spec, title: last.spec.title, rev: v.rev + 1, updated: Date.now(), history: v.history.slice(0, -1) };
    });
    return show(id);
  },

  async change(id, instruction, scene) {
    const { rev } = await show(id);
    await start(id, { kind: "change", message: "Working out the change" }, async (signal, tell) => {
      const v = await modify(id, (now) => ({ ...now, chat: [...now.chat, line("user", instruction)] }));
      const pictures = Object.keys((await show(id)).pictures);
      const made = await ask(id, "/device/change", { video: v.spec, instruction, scene, sources: sent(v), pictures }, signal, tell);
      await modify(id, (now) => {
        if (now.rev !== rev) throw new Error("The video changed while this was being worked out, so nothing was altered. Ask again.");
        const same = JSON.stringify(made.video) === JSON.stringify(now.spec);
        return { ...(same ? now : saved(now, made.video, instruction.slice(0, 120))), chat: [...now.chat, line("assistant", made.reply)] };
      });
    });
    return show(id);
  },

  async voice(id, voice) {
    let now = await show(id);
    const chosen = voice || now.voice.name || (await onDevice.options()).default_voice;
    if (chosen !== now.voice.name) now = await onDevice.edit(id, [{ op: "set_meta", meta: { voice: chosen } }]);
    const have = new Set(Object.keys(now.voice.lines));
    const texts = [...new Set(now.spec!.scenes.flatMap((s) => s.beats.filter((b) => b.say.trim() && !have.has(`${s.id}/${b.id}`)).map((b) => b.say.trim())))];
    await start(id, { kind: "voice", message: "Recording the voice", done: 0, total: texts.length }, async (signal, tell) => {
      const left = [...texts];
      let done = 0;
      const one = async () => {
        for (let text = left.shift(); text; text = left.shift()) {
          signal.throwIfAborted();
          const res = await request("/device/say", { method: "POST", body: JSON.stringify({ text, voice: chosen }), signal });
          const row: FileRow = { video: id, name: `voice/${crypto.randomUUID()}`, blob: await res.blob(), at: Date.now(), seconds: Number(res.headers.get("X-Seconds")), text, voice: chosen };
          if (!(row.seconds! > 0)) throw new Error("A recording came back empty. Try again.");
          // Saved line by line: a failure never loses what is already there.
          await put("files", row);
          const spoken = text.length;
          await modify(id, (v) => ({ ...v, usage: { ...v.usage, spoken_characters: v.usage.spoken_characters + spoken } }));
          done += 1;
          tell({ done, message: `Recorded ${done} of ${texts.length} lines` });
        }
      };
      const ends = await Promise.allSettled([one(), one(), one()]);
      const failed = ends.find((e) => e.status === "rejected");
      if (failed) throw failed.reason;
    });
    return show(id);
  },

  render() {
    throw new StudioError("The video is made in this browser. Press Export.", 400);
  },
  async stop(id) {
    working.get(id)?.stop.abort(new DOMException("Stopped.", "AbortError"));
    // Let the work put its things away first.
    for (let n = 0; working.has(id) && n < 40; n += 1) await new Promise((r) => setTimeout(r, 50));
  },

  async addPicture(id, given) {
    const file = await smaller(given);
    if (file.size > MAX_PICTURE) throw new StudioError("Pictures can be up to 10 MB.", 400);
    if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type) || !(await createImageBitmap(file).then((b) => (b.close(), true), () => false))) throw new StudioError("Use a PNG, JPEG, WebP or GIF picture.", 400);
    const base = file.name.replace(/\.\w+$/, "").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^[^a-z]+/, "").slice(0, 34).replace(/-+$/, "") || "picture";
    let added = base;
    await within<void>(["files"], "readwrite", (store, _give, stop) => {
      store("files").getAll(filesOf(id)).onsuccess = (e) => {
        const have = named((e.target as IDBRequest<FileRow[]>).result, "pictures").map(([name]) => name);
        if (have.length >= MAX_PICTURES) return stop(new StudioError(`A video can hold up to ${MAX_PICTURES} pictures.`, 400));
        for (let n = 2; have.includes(added); n += 1) added = `${base}-${n}`;
        store("files").put({ video: id, name: `pictures/${added}`, blob: file, at: Date.now() } satisfies FileRow);
      };
    });
    return { ...(await show(id)), added };
  },
};

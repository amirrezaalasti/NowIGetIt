/**
 * The escape hatch for coding agents: any drawing the catalogue lacks.
 *
 * The code runs in a frame with an opaque origin and no network, so it can draw
 * but cannot read the page, the user's session, or anything on the internet.
 */
import { h } from "../dom";
import type { ViewFactory } from "../view";

/** How to photograph each frame: only the code inside it can read what it drew. */
export const customFrames = new WeakMap<HTMLIFrameElement, () => Promise<string>>();

const POLICY = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:";

let threeSource: Promise<string> | null = null;
const loadThree = () =>
  (threeSource ??= fetch(new URL("./three-global.js", document.baseURI)).then((r) => {
    if (!r.ok) throw new Error("three.js is not available");
    return r.text();
  }));

const escapeScript = (code: string) => code.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");

const BOOT = `
let view = null;
let size = [1, 1];
const say = (m) => parent.postMessage({ studio: true, ...m }, "*");
addEventListener("error", (e) => say({ kind: "error", message: String(e.message) }));
addEventListener("message", async (e) => {
  const m = e.data;
  if (!m || !m.studio) return;
  try {
    if (m.kind === "init") {
      const root = document.getElementById("root");
      size = [m.width, m.height];
      view = await draw(root, m.width, m.height, m.colors, m.beats, globalThis.THREE);
      if (!view || typeof view.seek !== "function") throw new Error("custom code must return { seek(t) {} }");
      say({ kind: "ready" });
    } else if (m.kind === "seek") {
      if (view) await view.seek(m.t);
      say({ kind: "done", n: m.n });
    } else if (m.kind === "snap") {
      // Drawn again first: a 3D canvas is only readable straight after drawing.
      if (view) await view.seek(m.t);
      const root = document.getElementById("root");
      const twin = root.cloneNode(true);
      const from = root.querySelectorAll("canvas");
      twin.querySelectorAll("canvas").forEach((c, i) => {
        const img = document.createElement("img");
        img.src = from[i].toDataURL();
        img.style.cssText = c.style.cssText + ";width:" + from[i].clientWidth + "px;height:" + from[i].clientHeight + "px";
        img.className = c.className;
        c.replaceWith(img);
      });
      twin.querySelectorAll("script").forEach((x) => x.remove());
      const css = [...document.querySelectorAll("style")].map((x) => x.textContent).join("\\n").replace(/&/g, "&amp;").replace(/</g, "&lt;");
      const [w, h] = size;
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '"><foreignObject width="' + w + '" height="' + h + '"><div xmlns="http://www.w3.org/1999/xhtml" style="width:' + w + 'px;height:' + h + 'px"><style>' + css + '</style>' + new XMLSerializer().serializeToString(twin) + '</div></foreignObject></svg>';
      say({ kind: "done", n: m.n, picture: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg) });
    }
  } catch (err) {
    say({ kind: "error", n: m.n, message: String((err && err.message) || err) });
  }
});
say({ kind: "boot" });`;

export const customView: ViewFactory<"custom"> = (block, { theme, motion, start, beats }) => {
  motion.continuous = true;
  const el = h("div", "custom");
  const frame = document.createElement("iframe");
  frame.title = block.description;
  frame.setAttribute("sandbox", "allow-scripts");
  el.append(frame);

  let error = "";
  let n = 0;
  let at = 0;
  const waiting = new Map<number, (picture?: string) => void>();
  let onBoot = () => {};
  let onReady = () => {};
  const booted = new Promise<void>((r) => (onBoot = r));
  const ready = new Promise<void>((r) => (onReady = r));
  const post = (m: object) => frame.contentWindow?.postMessage({ studio: true, ...m }, "*");
  const listen = (e: MessageEvent) => {
    if (e.source !== frame.contentWindow || !e.data?.studio) return;
    const m = e.data as { kind: string; n?: number; message?: string; picture?: string };
    if (m.kind === "boot") onBoot();
    if (m.kind === "ready") onReady();
    if (m.kind === "error") {
      error ||= m.message ?? "custom code failed";
      onReady();
    }
    if (m.n !== undefined) {
      waiting.get(m.n)?.(m.picture);
      waiting.delete(m.n);
    }
  };
  window.addEventListener("message", listen);

  const withLimit = (p: Promise<void>, ms: number, what: string) => {
    let timer = 0;
    const late = new Promise<void>((r) => {
      timer = window.setTimeout(() => {
        error ||= `${what} took longer than ${ms / 1000}s`;
        r();
      }, ms);
    });
    return Promise.race([p, late]).finally(() => clearTimeout(timer));
  };

  const load = async () => {
    const three = block.uses.includes("three") ? `<script>${escapeScript(await loadThree())}</script>` : "";
    frame.srcdoc = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}"><style>html,body,#root{margin:0;width:100%;height:100%;overflow:hidden;background:transparent;color:${theme.ink};font:32px system-ui,sans-serif}</style><div id="root"></div>${three}<script>async function draw(root,width,height,colors,beats,THREE){${escapeScript(block.code)}\n}${BOOT}</script>`;
    await withLimit(booted, 8000, "loading");
  };
  customFrames.set(frame, async () => {
    await withLimit(loaded.then(() => ready), 9000, "setup");
    if (error) return "";
    n += 1;
    const id = n;
    let picture = "";
    const done = new Promise<void>((r) => waiting.set(id, (p) => ((picture = p ?? picture), r())));
    post({ kind: "snap", n: id, t: at });
    await withLimit(done, 5000, "drawing a frame");
    return picture;
  });
  const loaded = load().catch((err: Error) => void (error ||= err.message));
  let size: [number, number] = [0, 0];

  return {
    el,
    fill: true,
    resize(width, height) {
      size = [Math.round(width), Math.round(height)];
      void loaded.then(() => {
        const { ink, muted, accent, hot, sky, coral, violet, bg, line } = theme;
        post({ kind: "init", width: size[0], height: size[1], colors: { ink, muted, accent, hot, sky, coral, violet, bg, line }, beats: Object.fromEntries(Object.entries(beats).map(([k, v]) => [k, v - start])) });
      });
    },
    async seek(t) {
      await withLimit(loaded.then(() => ready), 9000, "setup");
      if (error) return;
      n += 1;
      const id = n;
      at = Math.max(0, t - start);
      const done = new Promise<void>((r) => waiting.set(id, () => r()));
      post({ kind: "seek", n: id, t: at });
      await withLimit(done, 5000, "seek()");
    },
    broken: () => error || false,
    dispose: () => window.removeEventListener("message", listen),
  };
};

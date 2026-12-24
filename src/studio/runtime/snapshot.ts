/**
 * Pictures of the stage, taken by the browser that shows it. The live page is
 * copied into an SVG image, which may hold ordinary page content but may load
 * nothing: fonts, pictures and canvases therefore go in as data.
 */
import type { Player } from "./player";

const HTML = "http://www.w3.org/1999/xhtml";
const NOTHING = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";
const LATE = /^((?!chrome|android|firefox).)*safari/i.test(navigator.userAgent);
const XLINK = "http://www.w3.org/1999/xlink";

const asData = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("a picture could not be read"));
    reader.readAsDataURL(blob);
  });

const files = new Map<string, Promise<string>>();
function dataOf(url: string): Promise<string> {
  if (url.startsWith("data:")) return Promise.resolve(url);
  let file = files.get(url);
  if (!file) {
    file = fetch(url)
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(`a file could not be loaded (${r.status})`))))
      .then(asData);
    file.catch(() => files.delete(url));
    files.set(url, file);
  }
  return file;
}

type Face = { key: string; css: string; url: string };
let sheet: Promise<{ rules: string; faces: Face[] }> | null = null;

/** "U+0000-00FF, U+131" in any spelling, as numbers. */
const range = (text: string) =>
  text
    .split(",")
    .map((part) => part.trim().replace(/^u\+/i, "").split("-").map((x) => parseInt(x, 16)))
    .map(([a, b]) => `${a}-${b ?? a}`)
    .sort()
    .join();
const faceKey = (family: string, weight: string, style: string, unicode: string) =>
  [family.replace(/["']/g, "").trim(), weight.replace(/\bnormal\b/, "400").replace(/\bbold\b/, "700").trim(), style.trim(), range(unicode || "U+0-10FFFF")].join("|").toLowerCase();

function styles() {
  return (sheet ??= (async () => {
    const at = new URL("player.css", document.baseURI);
    const text = await fetch(at).then((r) => (r.ok ? r.text() : Promise.reject(new Error("the stage styles could not be loaded"))));
    const faces: Face[] = [];
    const rules = text.replace(/@font-face\s*\{[^}]*\}/g, (css) => {
      const get = (name: string) => css.match(new RegExp(`[{;]\\s*${name}\\s*:\\s*([^;}]+)`))?.[1] ?? "";
      const url = css.match(/url\(["']?([^"')]+\.woff2)["']?\)/)?.[1];
      if (url) faces.push({ key: faceKey(get("font-family"), get("font-weight") || "400", get("font-style") || "normal", get("unicode-range")), css, url: new URL(url, at).href });
      return "";
    });
    return { rules, faces };
  })());
}

/** The font files the page has really used, written into their own rules. */
async function fontRules(): Promise<{ of: string; css: string }> {
  const { faces } = await styles();
  const used = new Set([...document.fonts].filter((f) => f.status === "loaded").map((f) => faceKey(f.family, f.weight, f.style, f.unicodeRange)));
  const mine = faces.filter((f) => used.has(f.key));
  const css = await Promise.all(mine.map(async (f) => f.css.replace(/src\s*:[^;}]+/, `src:url(${await dataOf(f.url)}) format("woff2")`)));
  return { of: mine.map((f) => f.key).join("\n"), css: css.join("") };
}

/** Copies the visible part of the stage, with everything it shows written into it. */
async function copyOf({ stage, frames: photos }: Player): Promise<HTMLElement> {
  const copy = stage.cloneNode(false) as HTMLElement;
  for (const part of stage.children) {
    if ((part as HTMLElement).style.visibility === "hidden") continue;
    const twin = part.cloneNode(true) as HTMLElement;
    copy.append(twin);
    // Read the canvases first: nothing may be drawn between the copy and this.
    const canvases = [...part.querySelectorAll("canvas")].map((c) => c.toDataURL());
    const twins = twin.querySelectorAll("canvas");
    canvases.forEach((data, i) => {
      const from = twins[i];
      const img = document.createElement("img");
      img.src = data;
      img.className = from.className;
      img.style.cssText = from.style.cssText;
      if (!img.style.width) img.style.width = `${part.querySelectorAll("canvas")[i].clientWidth}px`;
      if (!img.style.height) img.style.height = `${part.querySelectorAll("canvas")[i].clientHeight}px`;
      from.replaceWith(img);
    });
    const frames = [...part.querySelectorAll("iframe")];
    const holes = twin.querySelectorAll("iframe");
    await Promise.all([
      ...frames.map(async (frame, i) => {
        const img = document.createElement("img");
        const seen = frame.closest<HTMLElement>(".block")?.style.visibility !== "hidden";
        img.src = (seen && (await photos.get(frame)?.())) || NOTHING;
        img.style.cssText = "display:block;width:100%;height:100%;border:0";
        holes[i].replaceWith(img);
      }),
      ...[...twin.querySelectorAll("img")].map(async (img) => {
        if (!img.src.startsWith("data:")) img.src = await dataOf(img.src);
        img.removeAttribute("srcset");
        img.removeAttribute("loading");
      }),
      ...[...twin.querySelectorAll("image")].map(async (image) => {
        const href = image.getAttribute("href") ?? image.getAttributeNS(XLINK, "href") ?? "";
        if (href && !href.startsWith("data:") && !href.startsWith("#")) image.setAttribute("href", await dataOf(new URL(href, document.baseURI).href));
      }),
    ]);
  }
  return copy;
}

export class Camera {
  private fonts = { of: "", css: "" };
  private head = "";
  private last = "";
  private warm = false;
  readonly canvas = document.createElement("canvas");
  private readonly pen: CanvasRenderingContext2D;

  constructor(
    private readonly player: Player,
    scale: number,
  ) {
    // Encoders want even sides.
    const [width, height] = player.size;
    this.canvas.width = Math.round((width * scale) / 2) * 2;
    this.canvas.height = Math.round((height * scale) / 2) * 2;
    this.pen = this.canvas.getContext("2d", { alpha: false })!;
  }

  /** Draws the stage as it is now. Returns false when nothing had changed. */
  async shoot(): Promise<boolean> {
    const fonts = await fontRules();
    if (!this.head || fonts.of !== this.fonts.of) {
      this.fonts = fonts;
      this.warm = false;
      const [w, h] = this.player.size;
      const css = `${fonts.css}${(await styles()).rules}`.replace(/&/g, "&amp;").replace(/</g, "&lt;");
      // Full size here and scaled when drawn: Safari ignores a scale inside the image.
      this.head = encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><foreignObject x="0" y="0" width="${w}" height="${h}"><div xmlns="${HTML}"><style>${css}</style>`);
    }
    const body = new XMLSerializer().serializeToString(await copyOf(this.player));
    if (body === this.last) return false;
    this.last = body;
    await this.show(`data:image/svg+xml;charset=utf-8,${this.head}${encodeURIComponent(`${body}</div></foreignObject></svg>`)}`);
    return true;
  }

  private async show(url: string) {
    const { pen, canvas } = this;
    // A new one each time: Firefox may still draw the old picture after a change of source.
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("This browser could not draw a frame."));
      image.src = url;
    });
    const paint = () => pen.drawImage(image, 0, 0, canvas.width, canvas.height);
    // Safari says a picture is ready before the fonts and pictures inside it are,
    // and only starts on them once it is painted.
    const waits = !this.warm ? [60, 60, 60] : LATE && /<img|<image/.test(this.last) ? [0, 12] : [];
    this.warm = true;
    for (const ms of waits) {
      paint();
      await new Promise((r) => setTimeout(r, ms));
    }
    paint();
  }
}

/** Mounts scenes and draws any moment of a video. Same code previews and renders. */
import type { Block, Scene, VideoSpec } from "../spec";
import { LAYOUTS } from "../spec";
import { termPlaces } from "../plain";
import { blockWindow, buildTimeline, sceneAt, type Timeline, type VoiceTimings } from "../timeline";
import { cardsView } from "./blocks/cards";
import { chartView, flowView, imageView, timelineView } from "./blocks/diagrams";
import { customFrames, customView } from "./blocks/custom";
import { plotView } from "./blocks/plot";
import { scene2dView } from "./blocks/scene2d";
import { scene3dView } from "./blocks/scene3d";
import { codeView, equationView, listView, statView, tableView, textView } from "./blocks/words";
import { h, reveal, rich, union } from "./dom";
import { gather } from "./gather";
import { Motion, easeInOut } from "./motion";
import { directionOf, themeOf, type Theme } from "./theme";
import type { AnyFactory, View } from "./view";

const VIEWS = {
  text: textView,
  list: listView,
  cards: cardsView,
  equation: equationView,
  plot: plotView,
  chart: chartView,
  flow: flowView,
  code: codeView,
  table: tableView,
  stat: statView,
  timeline: timelineView,
  image: imageView,
  scene2d: scene2dView,
  scene3d: scene3dView,
  custom: customView,
} as unknown as Record<Block["type"], AnyFactory>;

export const STAGE_SIZE: Record<VideoSpec["aspect"], [number, number]> = {
  "16:9": [1920, 1080],
  "9:16": [1080, 1920],
  "1:1": [1080, 1080],
};
/** Text smaller than this share of its design size is reported. */
const SMALLEST = 0.62;
const EXIT = 0.35;

export type LayoutIssue = { scene: string; block?: string; message: string; broken?: true };
export type PlayerInput = { spec: VideoSpec; voice?: VoiceTimings; assets?: Record<string, string> };

type Mounted = { el: HTMLElement; motion: Motion; seek(t: number): Promise<void>; issues: LayoutIssue[]; collect(): LayoutIssue[]; dispose(): void };

export class Player {
  spec!: VideoSpec;
  timeline!: Timeline;
  readonly stage = h("div", "stage");
  /** How to photograph custom drawings, for the exporter. */
  readonly frames = customFrames;
  private caption = h("div", "caption");
  private theme!: Theme;
  private terms: ReturnType<typeof termPlaces> = [];
  private assets: Record<string, string> = {};
  private mounted = new Map<number, Promise<Mounted>>();
  private shown = -1;
  private turn = 0;

  constructor(host: HTMLElement) {
    host.append(this.stage);
  }

  get size() {
    return STAGE_SIZE[this.spec.aspect];
  }

  load({ spec, voice, assets }: PlayerInput): Timeline {
    this.clear();
    this.spec = spec;
    this.assets = assets ?? {};
    this.timeline = buildTimeline(spec, voice);
    const theme = (this.theme = themeOf(spec));
    this.terms = termPlaces(spec);
    const [w, height] = this.size;
    this.stage.className = `stage ${w > height ? "wide" : w < height ? "tall" : "square"} pattern-${theme.pattern} stroke-${theme.stroke}`;
    this.stage.dir = directionOf(spec.language);
    this.stage.lang = spec.language;
    Object.assign(this.stage.style, { width: `${w}px`, height: `${height}px` });
    for (const [k, v] of Object.entries(theme)) this.stage.style.setProperty(`--${k}`, typeof v === "number" && (k === "radius" || k === "edge") ? `${v}px` : String(v));
    this.stage.replaceChildren(this.caption);
    return this.timeline;
  }

  clear() {
    for (const m of this.mounted.values()) void m.then((v) => v.dispose());
    this.mounted.clear();
    this.shown = -1;
    this.turn += 1;
  }

  /** Draw global time `t`. Resolves once the picture is complete. */
  async seek(t: number): Promise<void> {
    const turn = ++this.turn;
    const index = sceneAt(this.timeline, t);
    const scene = await this.mount(index);
    if (turn !== this.turn) return;
    if (this.shown !== index) {
      for (const [i, other] of this.mounted) if (i !== index) void other.then((o) => (o.el.style.visibility = "hidden"));
      scene.el.style.visibility = "";
      this.shown = index;
      this.trim(index);
    }
    await scene.seek(t - this.timeline.scenes[index].start);
    const line = this.captionAt(t);
    this.caption.textContent = line;
    this.caption.style.visibility = line ? "" : "hidden";
  }

  /** Build a scene ahead of time so playback does not pause at the cut. */
  preload(index: number) {
    if (index < this.spec.scenes.length) void this.mount(index);
  }

  /** Earliest time from `t` on when the picture differs from the one at `t`. */
  async nextChange(t: number): Promise<number> {
    const index = sceneAt(this.timeline, t);
    const { start, duration } = this.timeline.scenes[index];
    const scene = await this.mount(index);
    const moving = start + scene.motion.nextChange(t - start);
    if (moving <= t) return t;
    let next = Math.min(moving, start + duration);
    if (this.spec.captions) {
      for (const c of this.timeline.captions) for (const edge of [c.start, c.end]) if (edge > t) next = Math.min(next, edge);
    }
    return next;
  }

  /** Lays out every scene and reports what does not fit. */
  async inspect(): Promise<LayoutIssue[]> {
    const out: LayoutIssue[] = [];
    for (let i = 0; i < this.spec.scenes.length; i += 1) {
      const { start, duration } = this.timeline.scenes[i];
      await this.seek(start + duration - EXIT - 0.05);
      out.push(...(await this.mount(i)).collect());
    }
    return out;
  }

  /** Why the scene on screen cannot be drawn, if something in it failed. */
  async broken(): Promise<LayoutIssue | undefined> {
    return (await this.mounted.get(this.shown))?.collect().find((i) => i.broken);
  }

  private captionAt(t: number): string {
    if (!this.spec.captions) return "";
    return this.timeline.captions.find((c) => t >= c.start && t < c.end)?.text ?? "";
  }

  private trim(index: number) {
    // Browsers allow few WebGL contexts, so keep only this scene and the next.
    for (const [i, m] of this.mounted) {
      if (i === index || i === index + 1) continue;
      this.mounted.delete(i);
      void m.then((v) => v.dispose());
    }
  }

  private mount(index: number): Promise<Mounted> {
    let m = this.mounted.get(index);
    if (!m) {
      m = this.build(this.spec.scenes[index], index);
      this.mounted.set(index, m);
    }
    return m;
  }

  private async build(scene: Scene, index: number): Promise<Mounted> {
    const { theme } = this;
    const time = this.timeline.scenes[index];
    const motion = new Motion(time);
    const issues: LayoutIssue[] = [];
    const el = h("section", `scene layout-${scene.layout}${this.spec.captions ? " captioned" : ""}`);
    el.style.visibility = "hidden";
    const titleRamp = motion.ramp(0, 0.6);
    const exit = motion.ramp(time.duration - EXIT, EXIT, easeInOut);
    const title = h("h1", "title");
    title.append(rich(scene.title, theme).el);
    if (scene.title) el.append(title);
    // A hard word is explained the first time it is spoken.
    const terms = this.terms.filter((x) => x.scene === scene.id).slice(0, 3).map((x) => {
      const node = h("p", "term");
      node.append(h("b", "", x.term), ` ${x.meaning}`);
      return { node, ramp: motion.ramp(motion.at(x.beat, 0.3), 0.6) };
    });
    if (terms.length) {
      const strip = h("div", "terms");
      strip.append(...terms.map((x) => x.node));
      el.append(strip);
    }
    const regions = h("div", "regions");
    el.append(regions);
    this.stage.insertBefore(el, this.caption);

    const names: readonly string[] = LAYOUTS[scene.layout];
    type Placed = { block: Block; view: View; box: HTMLElement; from: number; enter: (t: number) => number; leave: (t: number) => number };
    const placed: Placed[] = [];
    const areas = names.map((name) => {
      const region = h("div", "region");
      region.style.gridArea = name;
      regions.append(region);
      const here = scene.blocks.filter((b) => (b.region ?? names[0]) === name);
      // Blocks that are never on screen together share a row, so one can replace another.
      const rows: Array<{ used: Array<[number, number]>; fill: boolean }> = [];
      for (const block of here) {
        const [from, to] = blockWindow(block, time);
        const view = VIEWS[block.type](block, { theme, motion, start: from, assets: this.assets, beats: Object.fromEntries(time.beats.map((b) => [b.id, b.start])) });
        let row = rows.findIndex((r) => r.used.every(([a, b]) => b <= from + 0.01 || a >= to - 0.01));
        if (row < 0) row = rows.push({ used: [], fill: view.fill }) - 1;
        rows[row].used.push([from, to]);
        rows[row].fill ||= view.fill;
        const box = h("div", `block ${view.fill ? "fill" : "content"} type-${block.type}`);
        box.style.gridRow = String(row + 1);
        box.append(view.el);
        region.append(box);
        placed.push({
          block,
          view,
          box,
          from,
          enter: motion.ramp(from, 0.55),
          leave: block.until ? motion.ramp(to - 0.3, 0.3, easeInOut) : () => 0,
        });
      }
      region.style.gridTemplateRows = rows.map((r) => (r.fill ? "minmax(0,1fr)" : "auto")).join(" ");
      return { region, rows };
    });
    if (names.length > 1 && areas.some((a) => !a.rows.length)) regions.classList.add("sparse");

    // Load by the characters used, so accents and other alphabets are ready too.
    const sample = `${JSON.stringify(scene)}0123456789`;
    await Promise.all(
      [`400 40px ${theme.font}`, `650 40px ${theme.font}`, `italic 400 40px ${theme.font}`, `${theme.displayWeight} 60px ${theme.display}`, `400 30px "JetBrains Mono Variable"`].map((f) => document.fonts.load(f, sample).catch(() => [])),
    );
    await document.fonts.ready;
    await Promise.all(placed.map((p) => p.view.ready));

    const w0 = this.size[0];
    const minimum = this.size[1] * 0.3;
    for (const { region, rows } of areas) {
      const mine = placed.filter((p) => region.contains(p.box));
      // Too wide: shrink that block alone.
      const widths = new Map(mine.filter((p) => !p.view.fill).map((p) => [p, Math.min(1, p.box.clientWidth / Math.max(1, p.view.el.scrollWidth))]));
      // Too tall: shrink every text block in the region together, so sizes stay consistent.
      let scale = 1;
      const apply = () => mine.forEach((p) => p.view.fill || p.box.style.setProperty("--fit", String(scale * widths.get(p)!)));
      const overflow = () => {
        const fills = mine.filter((p) => p.view.fill).map((p) => p.box.clientHeight);
        return region.scrollHeight > region.clientHeight + 2 || el.scrollHeight > el.clientHeight + 2 || (rows.length > 1 && fills.some((height) => height < minimum));
      };
      apply();
      // A few words alone on a wide screen can be bigger.
      const roomy = scene.layout === "focus" && mine.length > 0 && mine.every((p) => !p.view.fill);
      while (roomy && scale < 1.5 && mine.every((p) => p.box.clientWidth * 1.05 < region.clientWidth * 0.8) && union(mine.map((p) => ({ x: 0, y: p.box.offsetTop, w: 1, h: p.box.offsetHeight }))).h * 1.05 < region.clientHeight * 0.72) {
        scale *= 1.05;
        apply();
      }
      while (overflow() && scale > 0.45) {
        scale *= 0.94;
        apply();
      }
      for (const p of mine) {
        const fit = p.view.fill ? 1 : scale * widths.get(p)!;
        if (fit < SMALLEST) issues.push({ scene: scene.id, block: p.block.id, message: `text had to shrink to ${Math.round(fit * 100)}% to fit; shorten it or give it a bigger region` });
      }
      if (overflow()) issues.push({ scene: scene.id, message: `region "${region.style.gridArea.split(" ")[0]}" holds more than fits` });
    }
    for (const { view, box } of placed) view.resize?.(box.clientWidth, box.clientHeight);

    // Measured on screen, where a preview may be scaled down.
    const seen = this.stage.getBoundingClientRect().width / w0 || 1;
    const boxOf = (node: HTMLElement) => { const r = node.getBoundingClientRect(); return { x: r.x / seen, y: r.y / seen, w: r.width / seen, h: r.height / seen }; };
    const shift = scene.layout === "title" ? () => [0, 0] : gather(motion, placed.flatMap((p) => (p.view.arrivals ?? [{ from: p.from, el: p.box }]).map((a) => ({ from: Math.max(a.from, p.from), box: boxOf(a.el) }))), boxOf(regions));

    return {
      el,
      motion,
      issues,
      collect: () => [
        ...issues,
        ...placed.flatMap((p) => {
          const at = { scene: scene.id, block: p.block.id };
          const why = p.view.broken?.();
          return [...(why ? [{ ...at, message: why, broken: true as const }] : []), ...(p.view.problems?.() ?? []).map((message) => ({ ...at, message }))];
        }),
      ],
      async seek(t) {
        const leaving = 1 - exit(t);
        reveal(title, titleRamp(t), 14);
        for (const { node, ramp } of terms) reveal(node, ramp(t), 10);
        el.style.opacity = String(leaving);
        const [dx, dy] = shift(t);
        regions.style.transform = dx || dy ? `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)` : "";
        await Promise.all(
          placed.map(({ view, box, enter, leave }) => {
            const p = enter(t) * (1 - leave(t));
            box.style.visibility = p > 0 ? "" : "hidden";
            reveal(box, p, enter(t) < 1 ? 20 : 0);
            return p > 0 ? view.seek(t) : undefined;
          }),
        );
      },
      dispose() {
        placed.forEach((p) => p.view.dispose?.());
        el.remove();
      },
    };
  }
}


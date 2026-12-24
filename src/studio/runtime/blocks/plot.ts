/** Function plots. Every mark is computed from an expression. */
import { evaluate, formatNumber, type Vars } from "../../expr";
import type { BlockOf } from "../../spec";
import { h, overlap, reveal, rich, s, set, type Rect } from "../dom";
import { easeInOut } from "../motion";
import { penFor, type Point } from "../pen";
import type { ViewFactory } from "../view";

const SAMPLES = 260;

export function niceTicks(lo: number, hi: number, about: number): number[] {
  const raw = (hi - lo) / Math.max(1, about);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((m) => m >= raw * 0.999)!;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

function integrate(f: (x: number) => number, a: number, b: number): number {
  const n = 200;
  const dx = (b - a) / n;
  let sum = f(a) + f(b);
  for (let i = 1; i < n; i += 1) sum += f(a + i * dx) * (i % 2 ? 4 : 2);
  return (sum * dx) / 3;
}

type Label = { el: HTMLElement; update: (vars: Vars) => boolean; side: number; place: (t: number) => { x: number; y: number; vars: Vars } | null; w: number; h: number };
const SIDES: Array<[number, number]> = [[1, -1], [-1, -1], [1, 1], [-1, 1], [1, 0], [-1, 0], [0, -1], [0, 1]];

export const plotView: ViewFactory<"plot"> = (block, { theme, motion, start }) => {
  const el = h("div", "plot");
  el.dir = "ltr";
  const svg = s("svg");
  const marks = h("div", "marks");
  el.append(svg, marks);

  const params = motion.params(block.params, block.steps, start);
  const [x0, x1] = block.x;
  const [y0, y1] = block.y;
  const fns = new Map(block.curves.map((c) => [c.id, (x: number, vars: Vars) => evaluate(c.expr, { ...vars, x }, Number.NaN)]));
  const ramps = {
    axes: motion.ramp(start, 0.6),
    curves: block.curves.map((c, i) => motion.ramp(motion.at(c.at, start + 0.35 + (c.at ? 0 : i * 0.25)), 1.3, easeInOut)),
    points: block.points.map((p) => motion.ramp(motion.at(p.at, start + (p.at ? 0 : 1.2)), 0.45)),
    tangents: block.tangents.map((p) => motion.ramp(motion.at(p.at, start + (p.at ? 0 : 1.3)), 0.6)),
    areas: block.areas.map((p) => motion.ramp(motion.at(p.at, start + (p.at ? 0 : 1.3)), 1, easeInOut)),
  };

  let W = 0;
  let H = 0;
  let box = { l: 0, r: 0, t: 0, b: 0 };
  const px = (x: number) => box.l + ((x - x0) / (x1 - x0)) * (box.r - box.l);
  const py = (y: number) => box.b - ((y - y0) / (y1 - y0)) * (box.b - box.t);

  const axes = s("g", { class: "axes" });
  const clipId = `clip-${block.id}-${Math.round(start * 1000)}`;
  const clip = s("clipPath", { id: clipId });
  const clipRect = s("rect");
  clip.append(clipRect);
  const plotArea = s("g", { "clip-path": `url(#${clipId})` });
  const over = s("g");
  const defs = s("defs");
  defs.append(clip);
  svg.append(defs, axes, plotArea, over);

  const areaEls = block.areas.map((a) => s("path", { fill: theme[a.color], "fill-opacity": 0.26 }));
  const curveEls = block.curves.map((c) => s("path", { fill: "none", stroke: theme[c.color], "stroke-width": 6, "stroke-linecap": "round", "stroke-linejoin": "round", ...(c.dashed ? { "stroke-dasharray": "16 14" } : {}) }));
  const tangentEls = block.tangents.map((c) => s("line", { stroke: theme[c.color], "stroke-width": 5, "stroke-linecap": "round" }));
  const guideEls = block.points.map((p) => (p.guides ? s("path", { fill: "none", stroke: theme[p.color], "stroke-width": 3, "stroke-dasharray": "8 9", opacity: 0.7 }) : null));
  const pointEls = block.points.map((p) => s("circle", { r: 13, fill: theme[p.color], stroke: theme.bg, "stroke-width": 5 }));
  plotArea.append(...areaEls, ...curveEls, ...tangentEls);
  over.append(...guideEls.filter((g) => g !== null), ...pointEls);

  const pointAt = (p: BlockOf<"plot">["points"][number], vars: Vars) => {
    const x = evaluate(p.x, vars, Number.NaN);
    const y = p.curve ? (fns.get(p.curve)?.(x, vars) ?? Number.NaN) : evaluate(p.y ?? 0, vars, Number.NaN);
    return { x, y };
  };
  const slopeAt = (curve: string, x: number, vars: Vars) => {
    const f = fns.get(curve)!;
    const d = (x1 - x0) * 1e-5;
    return (f(x + d, vars) - f(x - d, vars)) / (2 * d);
  };

  const labels: Label[] = [];
  const addLabel = (text: string | undefined, color: string, ramp: (t: number) => number, place: Label["place"]) => {
    if (!text) return;
    const content = rich(text, theme);
    const node = h("div", "mark");
    node.style.color = color;
    node.append(content.el);
    marks.append(node);
    labels.push({ el: node, update: content.update, side: 0, w: 0, h: 0, place: (t) => (ramp(t) > 0 ? place(t) : null) });
    fade.push([node, ramp]);
  };
  const fade: Array<[HTMLElement, (t: number) => number]> = [];

  block.points.forEach((p, i) =>
    addLabel(p.label, theme[p.color], ramps.points[i], (t) => {
      const vars = params(t);
      const at = pointAt(p, vars);
      return { x: px(at.x), y: py(at.y), vars: { ...vars, ...at } };
    }),
  );
  block.tangents.forEach((g, i) =>
    addLabel(g.label, theme[g.color], ramps.tangents[i], (t) => {
      const vars = params(t);
      const x = evaluate(g.x, vars);
      const y = fns.get(g.curve)!(x, vars);
      return { x: px(x), y: py(y), vars: { ...vars, x, y, slope: slopeAt(g.curve, x, vars) } };
    }),
  );
  block.areas.forEach((a, i) =>
    addLabel(a.label, theme[a.color], ramps.areas[i], (t) => {
      const vars = params(t);
      const f = (x: number) => fns.get(a.curve)!(x, vars);
      const from = evaluate(a.from, vars);
      const to = evaluate(a.to, vars);
      const mid = (from + to) / 2;
      return { x: px(mid), y: (py(0) + py(f(mid))) / 2, vars: { ...vars, area: integrate(f, from, to) } };
    }),
  );
  block.curves.forEach((c, i) =>
    addLabel(c.label, theme[c.color], (t) => Math.max(0, ramps.curves[i](t) * 4 - 3), (t) => {
      const vars = params(t);
      const f = fns.get(c.id)!;
      // Rightmost place where the curve is comfortably inside the axes.
      for (let k = 0.94; k > 0.05; k -= 0.03) {
        const x = x0 + (x1 - x0) * k;
        const y = f(x, vars);
        if (y > y0 + (y1 - y0) * 0.08 && y < y1 - (y1 - y0) * 0.1) return { x: px(x), y: py(y), vars };
      }
      return null;
    }),
  );

  const rectFor = (l: Label, at: { x: number; y: number }, side: number): Rect => {
    const [sx, sy] = SIDES[side];
    const gap = 20;
    return {
      x: at.x + (sx > 0 ? gap : sx < 0 ? -gap - l.w : -l.w / 2),
      y: at.y + (sy > 0 ? gap : sy < 0 ? -gap - l.h : -l.h / 2) + (sx ? sy * -6 : 0),
      w: l.w,
      h: l.h,
    };
  };

  /**
   * Each label keeps one side for its whole life, chosen by trying every side
   * at moments across the scene. Choosing per frame would make labels jump.
   */
  const chooseSides = () => {
    const end = motion.time.duration;
    const times = Array.from({ length: 14 }, (_, i) => start + ((end - start) * (i + 1)) / 14);
    const curvePoints = times.map((t) => {
      const vars = params(t);
      return block.curves.flatMap((c, n) =>
        ramps.curves[n](t) < 0.5 ? [] : Array.from({ length: 90 }, (_, i) => x0 + ((x1 - x0) * i) / 89).map((x) => [px(x), py(fns.get(c.id)!(x, vars))]),
      );
    });
    const taken: Rect[][] = times.map(() => []);
    times.forEach((t, k) =>
      block.points.forEach((p, i) => {
        if (ramps.points[i](t) <= 0) return;
        const at = pointAt(p, params(t));
        taken[k].push({ x: px(at.x) - 16, y: py(at.y) - 16, w: 32, h: 32 });
      }),
    );
    for (const l of labels) {
      l.w = 0;
      for (const t of times) {
        const at = l.place(t);
        if (!at) continue;
        l.update(at.vars);
        l.w = Math.max(l.w, l.el.offsetWidth);
        l.h = Math.max(l.h, l.el.offsetHeight);
      }
      let best = Infinity;
      SIDES.forEach((_side, n) => {
        let cost = n * 0.5;
        times.forEach((t, k) => {
          const at = l.place(t);
          if (!at) return;
          const r = rectFor(l, at, n);
          const inside = overlap(r, { x: box.l - 6, y: 0, w: W - box.l + 6, h: box.b });
          cost += ((r.w * r.h - inside) / (r.w * r.h || 1)) * 60;
          for (const o of taken[k]) cost += (overlap(r, o) / (r.w * r.h || 1)) * 50;
          for (const [cx, cy] of curvePoints[k]) if (cx > r.x && cx < r.x + r.w && cy > r.y && cy < r.y + r.h) cost += 1.4;
        });
        if (cost < best) {
          best = cost;
          l.side = n;
        }
      });
      times.forEach((t, k) => {
        const at = l.place(t);
        if (at) taken[k].push(rectFor(l, at, l.side));
      });
    }
  };

  const pen = penFor(theme);
  const straight = ([a, b]: Point[]) => `M${a[0]} ${a[1]}L${b[0]} ${b[1]}`;
  const drawAxes = () => {
    axes.replaceChildren();
    const line = (a: number, b: number, c: number, d: number, strong = false) =>
      axes.append(s("path", { d: (strong ? pen : straight)([[a, b], [c, d]], false, a + b), fill: "none", stroke: strong ? theme.muted : theme.line, "stroke-width": strong ? 3 : 1.5 }));
    const label = (text: string, x: number, y: number, anchor: string, size = 28) => {
      const node = s("text", { x, y, "text-anchor": anchor, fill: theme.muted, "font-size": size });
      node.textContent = text;
      axes.append(node);
    };
    const yAxisX = x0 <= 0 && x1 >= 0 ? px(0) : box.l;
    const xAxisY = y0 <= 0 && y1 >= 0 ? py(0) : box.b;
    for (const v of niceTicks(x0, x1, W / 190)) {
      line(px(v), box.t, px(v), box.b);
      label(formatNumber(v), px(v), box.b + 40, "middle");
    }
    for (const v of niceTicks(y0, y1, H / 120)) {
      line(box.l, py(v), box.r, py(v));
      label(formatNumber(v), box.l - 16, py(v) + 10, "end");
    }
    line(box.l, xAxisY, box.r, xAxisY, true);
    line(yAxisX, box.t, yAxisX, box.b, true);
    if (block.xLabel) label(block.xLabel, (box.l + box.r) / 2, H - 12, "middle", 30);
    if (block.yLabel) label(block.yLabel, box.l, 32, "start", 30);
  };

  const curvePath = (f: (x: number) => number, upTo: number): string => {
    const parts: Point[][] = [];
    let down = false;
    let lastY = 0;
    const span = y1 - y0;
    for (let i = 0; i <= SAMPLES; i += 1) {
      const x = x0 + ((x1 - x0) * upTo * i) / SAMPLES;
      const y = f(x);
      // Lift the pen at asymptotes instead of drawing a vertical line.
      if (!Number.isFinite(y) || (down && Math.abs(y - lastY) > span * 3)) {
        down = false;
        if (!Number.isFinite(y)) continue;
      }
      const cy = Math.max(y0 - span * 2, Math.min(y1 + span * 2, y));
      if (!down) parts.push([]);
      parts[parts.length - 1].push([px(x), py(cy)]);
      down = true;
      lastY = y;
    }
    return parts.map((p) => pen(p)).join("");
  };

  return {
    el,
    fill: true,
    resize(width, height) {
      W = width;
      H = height;
      const widest = Math.max(...niceTicks(y0, y1, H / 120).map((v) => formatNumber(v).length));
      box = { l: 34 + widest * 15, r: W - 24, t: block.yLabel ? 58 : 20, b: H - (block.xLabel ? 104 : 58) };
      set(svg, { width: W, height: H, viewBox: `0 0 ${W} ${H}` });
      set(clipRect, { x: box.l, y: box.t, width: box.r - box.l, height: box.b - box.t });
      drawAxes();
      chooseSides();
    },
    seek(t) {
      const vars = params(t);
      axes.style.opacity = String(ramps.axes(t));
      block.curves.forEach((c, i) => {
        const p = ramps.curves[i](t);
        const f = fns.get(c.id)!;
        curveEls[i].setAttribute("d", p > 0 ? curvePath((x) => f(x, vars), p) : "");
      });
      block.areas.forEach((a, i) => {
        const p = ramps.areas[i](t);
        const f = fns.get(a.curve)!;
        const from = evaluate(a.from, vars);
        const to = from + (evaluate(a.to, vars) - from) * p;
        let d = "";
        if (p > 0) {
          const base = py(Math.max(y0, Math.min(y1, 0)));
          d = `M${px(from)} ${base}`;
          for (let k = 0; k <= 90; k += 1) {
            const x = from + ((to - from) * k) / 90;
            d += `L${px(x).toFixed(1)} ${py(f(x, vars)).toFixed(1)}`;
          }
          d += `L${px(to)} ${base}Z`;
        }
        areaEls[i].setAttribute("d", d);
      });
      block.tangents.forEach((g, i) => {
        const p = ramps.tangents[i](t);
        const x = evaluate(g.x, vars);
        const y = fns.get(g.curve)!(x, vars);
        const slope = slopeAt(g.curve, x, vars);
        // Constant length on screen, whatever the slope.
        const ux = (box.r - box.l) / (x1 - x0);
        const uy = (box.b - box.t) / (y1 - y0);
        const len = Math.min(W, H) * 0.3 * p;
        const angle = Math.atan2(slope * uy, ux);
        set(tangentEls[i], {
          x1: px(x) - Math.cos(angle) * len,
          y1: py(y) + Math.sin(angle) * len,
          x2: px(x) + Math.cos(angle) * len,
          y2: py(y) - Math.sin(angle) * len,
          opacity: Number.isFinite(slope) ? Math.min(1, p * 2) : 0,
        });
      });
      block.points.forEach((pt, i) => {
        const p = ramps.points[i](t);
        const at = pointAt(pt, vars);
        const ok = Number.isFinite(at.x) && Number.isFinite(at.y);
        set(pointEls[i], { cx: ok ? px(at.x) : 0, cy: ok ? py(at.y) : 0, r: 13 * p, opacity: ok ? 1 : 0 });
        const guide = guideEls[i];
        if (guide) {
          const xAxisY = py(Math.max(y0, Math.min(y1, 0)));
          const yAxisX = px(Math.max(x0, Math.min(x1, 0)));
          set(guide, { d: ok ? `M${px(at.x)} ${xAxisY}V${py(at.y)}H${yAxisX}` : "", opacity: 0.7 * p });
        }
      });
      for (const l of labels) {
        const at = l.place(t);
        if (!at || !Number.isFinite(at.x + at.y)) {
          l.el.style.visibility = "hidden";
          continue;
        }
        l.update(at.vars);
        const r = rectFor(l, at, l.side);
        l.el.style.visibility = "";
        // Right-aligned labels grow away from their point as digits change.
        const x = SIDES[l.side][0] < 0 ? r.x + r.w - l.el.offsetWidth : r.x;
        l.el.style.left = `${Math.max(0, Math.min(W - l.w, x)).toFixed(1)}px`;
        l.el.style.top = `${Math.max(0, Math.min(H - l.h, r.y)).toFixed(1)}px`;
      }
      for (const [node, ramp] of fade) reveal(node, ramp(t), 0);
    },
    problems: () => (box.b - box.t < 200 ? ["the plot has too little height; give it its own region"] : []),
  };
};

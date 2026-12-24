/** Flat drawings: pictures, shapes and arrows that move by expression. */
import { evaluate, type Vars } from "../../expr";
import { usesTime } from "../../moving";
import type { BlockOf, Object2D } from "../../spec";
import { h, overlap, rich, s, set, union, type Rect } from "../dom";
import { easeInOut, mix, type Ramp } from "../motion";
import { picture } from "../picture";
import { penFor } from "../pen";
import type { ViewFactory } from "../view";
import { niceTicks } from "./plot";

type P = [number, number];
const num = (v: string | number | undefined, vars: Vars, fallback = 0) => (v === undefined ? fallback : evaluate(v, vars, Number.NaN));
const turn = ([x, y]: P, degrees: number): P => {
  const a = (degrees * Math.PI) / 180;
  return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
};

type Strip = Extract<Object2D, { kind: "strip" }>;
const cellsOf = (o: Strip) => (typeof o.cells === "string" ? [...o.cells] : o.cells.map(String));
/** Long words need a wide, flat cell; single letters a square one. */
const cellShape = (o: Strip) => (Math.max(...cellsOf(o).map((c) => c.length)) > 3 ? 0.55 : 1);

/** Outline of an object in world units. Lines and curves are open. */
function outline(o: Object2D, vars: Vars, drawn = 1): { points: P[]; open: boolean } {
  const at: P = [num(o.position[0], vars), num(o.position[1], vars)];
  const spin = num(o.rotation, vars);
  const place = (list: P[]) => list.map((p) => turn(p, spin)).map(([x, y]): P => [at[0] + x, at[1] + y]);
  const box = (w: number, hh: number) => place([[-w / 2, -hh / 2], [w / 2, -hh / 2], [w / 2, hh / 2], [-w / 2, hh / 2]]);
  switch (o.kind) {
    case "picture": {
      const size = num(o.size, vars);
      return { points: box(size, size), open: false };
    }
    case "circle": {
      const r = num(o.radius, vars);
      return { points: Array.from({ length: 96 }, (_, i): P => [at[0] + r * Math.cos((i / 96) * Math.PI * 2), at[1] + r * Math.sin((i / 96) * Math.PI * 2)]), open: false };
    }
    case "box":
      return { points: box(num(o.size[0], vars), num(o.size[1], vars)), open: false };
    case "polygon":
      return { points: place(o.points.map(([x, y]) => [num(x, vars), num(y, vars)])), open: false };
    case "line":
    case "arrow": {
      const to: P = [num(o.to[0], vars), num(o.to[1], vars)];
      return { points: [at, [mix(at[0], to[0], drawn), mix(at[1], to[1], drawn)]], open: true };
    }
    case "curve": {
      const u0 = num(o.u[0], vars);
      const u1 = num(o.u[1], vars);
      const n = 160;
      const points = Array.from({ length: n + 1 }, (_, i): P => {
        const u = u0 + (u1 - u0) * drawn * (i / n);
        return [num(o.x, { ...vars, u }), num(o.y, { ...vars, u })];
      });
      return { points: place(points), open: true };
    }
    case "angle": {
      const r = num(o.radius, vars);
      const a = num(o.from, vars);
      const b = mix(a, num(o.to, vars), drawn);
      return { points: Array.from({ length: 33 }, (_, i): P => { const v = ((a + ((b - a) * i) / 32) * Math.PI) / 180; return [at[0] + r * Math.cos(v), at[1] + r * Math.sin(v)]; }), open: true };
    }
    case "strip": {
      const w = num(o.size, vars);
      const hh = w * cellShape(o);
      const n = cellsOf(o).length;
      const [x0, x1, y0, y1] = o.direction === "right" ? [-w / 2, w * (n - 0.5), -hh / 2, hh / 2] : [-w / 2, w / 2, hh / 2 - hh * n, hh / 2];
      return { points: place([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]), open: false };
    }
    case "text":
      return { points: [at], open: false };
  }
}

const bounds = (points: P[]): Rect => {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
};

type Side = "in" | "below" | "above" | "right" | "left" | "upright" | "upleft" | "downright" | "downleft";
const GAP = 12;
function beside(r: Rect, side: Side, w: number, hh: number): Rect {
  const cx = r.x + r.w / 2 - w / 2;
  const cy = r.y + r.h / 2 - hh / 2;
  const right = r.x + r.w + GAP;
  const left = r.x - GAP - w;
  const below = r.y + r.h + GAP - 4;
  const above = r.y - GAP - hh + 4;
  const [x, y] = ({ in: [cx, cy], below: [cx, below], above: [cx, above], right: [right, cy], left: [left, cy], upright: [right, above], upleft: [left, above], downright: [right, below], downleft: [left, below] } as Record<Side, P>)[side];
  return { x, y, w, h: hh };
}
const CLOSED: Side[] = ["in", "below", "above", "right", "left"];
const OPEN: Side[] = ["above", "right", "left", "below", "upright", "upleft", "downright", "downleft"];
/** Where along a line its label may sit: near the middle, or past either end. */
const ALONG = [0.55, 1, 0];

/** A label set outside the drawing, with a line to a point on its object. */
type Lead = { side: "left" | "right"; point: number; drop: number };

type Item = {
  o: Object2D;
  g: SVGGElement;
  shape: SVGElement;
  label: { el: HTMLElement; update(vars: Vars): boolean; side: Side; along: number; w: number; h: number; lead: Lead | null; line: SVGPathElement } | null;
  from: number;
  shown: (t: number) => number;
  drawn: Ramp;
  cells: Array<{ g: SVGGElement; box: SVGRectElement; text: SVGTextElement }>;
};

export const scene2dView: ViewFactory<"scene2d"> = (block: BlockOf<"scene2d">, { theme, motion, start }) => {
  const el = h("div", "scene2d");
  el.dir = "ltr";
  const svg = s("svg");
  const defs = s("defs");
  const back = s("g");
  const front = s("g");
  const marks = h("div", "marks");
  const leads = s("g");
  svg.append(defs, back, front, leads);
  el.append(svg, marks);
  if (usesTime(block.objects)) motion.continuous = true;
  const params = motion.params(block.params, block.steps, start);
  const waits: Promise<void>[] = [];
  const gridIn = motion.ramp(start, 0.5);
  const pen = penFor(theme);
  const focus = motion.focus((block.steps ?? []).filter((x) => x.highlight), start);

  const items = block.objects.map((o, i): Item => {
    const color = theme[o.color];
    const g = s("g");
    let shape: SVGElement;
    const open = o.kind === "line" || o.kind === "arrow" || o.kind === "curve" || o.kind === "angle";
    if (o.kind === "picture") {
      const art = picture(o.picture);
      waits.push(art.ready);
      shape = art.el;
    } else if (o.kind === "strip") {
      shape = s("g");
    } else {
      const fill = open || o.fill === "none" || o.kind === "text" ? "none" : color;
      shape = s("path", { fill, "fill-opacity": o.fill === "solid" ? 1 : 0.2, stroke: o.kind === "text" ? "none" : color, "stroke-width": 6, "stroke-linejoin": "round", "stroke-linecap": "round" });
      if ("dashed" in o && o.dashed) shape.setAttribute("stroke-dasharray", "15 14");
      if (o.kind === "arrow") {
        const id = `tip-${block.id}-${i}-${Math.round(start * 1000)}`;
        const tip = s("marker", { id, viewBox: "0 0 10 10", refX: 7, refY: 5, markerWidth: 4.6, markerHeight: 4.6, orient: "auto" });
        tip.append(s("path", { d: "M0 0L10 5L0 10z", fill: color }));
        defs.append(tip);
        shape.setAttribute("marker-end", `url(#${id})`);
      }
    }
    const cells = o.kind !== "strip" ? [] : cellsOf(o).map((content) => {
      const cell = s("g");
      const box = s("rect", { fill: o.fill === "none" ? "none" : color, "fill-opacity": o.fill === "solid" ? 1 : 0.16, stroke: color, "stroke-width": 4 });
      const text = s("text", { "text-anchor": "middle", fill: o.fill === "solid" ? theme.bg : theme.ink, "font-weight": 650 });
      text.textContent = content;
      cell.append(box, text);
      shape.append(cell);
      return { g: cell, box, text };
    });
    g.append(shape);
    front.append(g);
    const words = o.kind === "text" ? o.text : o.label;
    let label: Item["label"] = null;
    if (words) {
      const content = rich(words, theme);
      const node = h("div", o.kind === "text" ? "mark mark-text" : "mark");
      node.style.color = o.kind === "text" && o.color === "accent" ? theme.ink : color;
      if (o.kind === "text") node.style.fontSize = `${40 * o.size}px`;
      node.append(content.el);
      marks.append(node);
      label = { el: node, update: content.update, side: "in", along: ALONG[0], w: 0, h: 0, lead: null, line: s("path", { fill: "none", stroke: color, "stroke-width": 3, "stroke-linecap": "round" }) };
      leads.append(label.line);
    }
    const from = motion.at(o.at, start + (o.at ? 0 : Math.min(i * 0.09, 0.9)));
    const enter = motion.ramp(from, 0.5);
    const leave = o.until ? motion.ramp(motion.at(o.until, start), 0.35, easeInOut) : () => 0;
    return { o, g, shape, label, cells, from, drawn: open ? motion.ramp(from, 0.8, easeInOut) : enter, shown: (t) => enter(t) * (1 - leave(t)) };
  });

  let W = 1;
  let H = 1;
  let unit = 1;
  let cx = 0;
  let cy = 0;
  /** Space kept at the sides for labels with leader lines. */
  let aside = 0;
  let extent: Rect = { x: 0, y: 0, w: 1, h: 1 };
  const X = (x: number) => W / 2 + (x - cx) * unit;
  const Y = (y: number) => H / 2 - (y - cy) * unit;
  const toPx = (points: P[]): P[] => points.map(([x, y]) => [X(x), Y(y)]);
  const varsAt = (t: number) => ({ ...params(t), t: Math.max(0, t - start) });
  const moments = () => Array.from({ length: 18 }, (_, i) => start + 0.6 + ((motion.time.duration - start - 0.6) * i) / 17);
  /** Just before each beat ends everything has stopped, and stays in view. */
  const rests = () => motion.time.beats.map((b) => b.end - 0.05).filter((t) => t > start + 0.5);

  const frame = () => {
    let view = block.view ? { x: block.view.x[0], y: block.view.y[0], w: block.view.x[1] - block.view.x[0], h: block.view.y[1] - block.view.y[0] } : null;
    if (!view) {
      const all = moments().flatMap((t) => items.flatMap((it) => (it.shown(t) > 0 ? outline(it.o, varsAt(t)).points : [])));
      const good = all.filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
      view = good.length ? bounds(good) : { x: -1, y: -1, w: 2, h: 2 };
    }
    const labelled = items.some((it) => it.label && it.o.kind !== "text");
    const pad = block.view ? 0 : labelled ? 74 : 26;
    unit = Math.min((W - Math.max(pad, aside) * 2) / Math.max(view.w, 0.2), (H - pad * 2) / Math.max(view.h, 0.2));
    cx = view.x + view.w / 2;
    cy = view.y + view.h / 2;
  };

  const thick = (it: Item, vars: Vars) => ("thickness" in it.o && it.o.thickness !== undefined ? Math.max(2, num(it.o.thickness, vars) * unit) : 6);
  /**
   * What a label should stay off. Outlines count as a string of small boxes, so
   * a label may sit beside a diagonal or inside a ring, but not across an edge.
   */
  const solid = (it: Item, points: P[], open: boolean, width: number): Array<{ r: Rect; cost: number }> => {
    if (it.o.kind === "text") return [];
    if (it.o.kind === "picture" || it.o.kind === "strip" || it.o.fill === "solid") return [{ r: bounds(points), cost: 24 }];
    const size = Math.max(18, width + 6);
    const edges = (open ? points.slice(1) : [...points.slice(1), points[0]]).flatMap((p, i) => {
      const from = points[i];
      const n = Math.min(60, Math.max(1, Math.ceil(Math.hypot(p[0] - from[0], p[1] - from[1]) / size)));
      return Array.from({ length: n }, (_, k) => ({ r: { x: mix(from[0], p[0], k / n) - size / 2, y: mix(from[1], p[1], k / n) - size / 2, w: size, h: size }, cost: 30 }));
    });
    return open || it.o.fill === "none" ? edges : [...edges, { r: bounds(points), cost: 1.5 }];
  };
  const anchor = (points: P[], open: boolean, along: number): Rect => {
    if (!open) return bounds(points);
    const at = along * (points.length - 1);
    const i = Math.min(points.length - 2, Math.floor(at));
    const spot = [mix(points[i][0], points[i + 1][0], at - i), mix(points[i][1], points[i + 1][1], at - i)];
    return { x: spot[0] - 6, y: spot[1] - 6, w: 12, h: 12 };
  };

  const leadRect = (px: P[], lead: Lead, w: number, hh: number): Rect => {
    const y = px[Math.floor(lead.point * (px.length - 1))][1] - hh / 2 + lead.drop * hh;
    return { x: lead.side === "right" ? extent.x + extent.w + 46 : extent.x - 46 - w, y: Math.max(0, Math.min(H - hh, y)), w, h: hh };
  };
  let clashes: string[] = [];
  /** One side per label for the whole scene: choosing per frame would make it jump. */
  const chooseSides = () => {
    clashes = [];
    const resting = rests();
    // Where things stop matters more than where they pass through.
    const seen = new Map<string, { t: number; weight: number; rest: boolean }>();
    for (const [t, rest] of [...resting.map((t) => [t, true] as const), ...moments().map((t) => [t, false] as const)]) {
      const key = JSON.stringify(items.map((it) => (it.shown(t) < 0.5 ? 0 : outline(it.o, varsAt(t)).points.slice(0, 5).map((p) => p.map((v) => Math.round(v * 200))))));
      const old = seen.get(key);
      if (old) old.weight += rest ? 4 : 1;
      else seen.set(key, { t, weight: rest ? 4 : 1, rest });
    }
    const times = [...seen.values()];
    const shapes = times.map(({ t }) => items.map((it) => {
      if (it.shown(t) < 0.5) return null;
      const vars = varsAt(t);
      const { points, open } = outline(it.o, vars);
      const px = toPx(points);
      return px.every(([x, y]) => Number.isFinite(x + y)) ? { solid: solid(it, px, open, thick(it, vars)), px, open } : null;
    }));
    const boxes = shapes.flat().flatMap((x) => (x && x.px.length > 1 ? [bounds(x.px)] : []));
    if (boxes.length) extent = union(boxes);
    const taken: Array<Array<{ r: Rect; n: number }>> = times.map(() => []);
    // Text says exactly where it goes, so labels make way for it.
    const order = items.map((_, n) => n).sort((x, y) => Number(items[y].o.kind === "text") - Number(items[x].o.kind === "text"));
    const nameOf = (n: number) => { const o = items[n].o; return o.kind === "text" ? o.text : (o.label ?? o.id); };
    for (const n of order) {
      const it = items[n];
      if (!it.label) continue;
      for (const { t } of times) {
        it.label.update(varsAt(t));
        it.label.w = Math.max(it.label.w, it.label.el.offsetWidth);
        it.label.h = Math.max(it.label.h, it.label.el.offsetHeight);
      }
      const { w, h: hh } = it.label;
      const area = w * hh || 1;
      const open = shapes.find((row) => row[n])?.[n]?.open ?? false;
      let best = Infinity;
      const sides: Side[] = it.o.kind === "text" ? ["in"] : open ? OPEN : it.o.kind === "picture" || it.o.kind === "strip" ? CLOSED.slice(1) : CLOSED;
      for (const [far, along] of (open ? ALONG : [0]).entries()) {
        sides.forEach((side, rank) => {
          let cost = rank * 0.4 + far * 1.2;
          times.forEach(({ weight }, k) => {
            const mine = shapes[k][n];
            if (!mine) return;
            const spot = anchor(mine.px, mine.open, along);
            let here = 0;
            if (side === "in" && it.o.kind !== "text" && (spot.w < w + 14 || spot.h < hh + 8)) here += 40;
            // Words in the hole of a ring read as the name of the hole.
            if (side === "in" && it.o.fill === "none") here += 9;
            const r = beside(spot, side, w, hh);
            here += ((area - overlap(r, { x: 0, y: 0, w: W, h: H })) / area) * 60;
            for (const o of taken[k]) here += (overlap(r, o.r) / area) * 70;
            shapes[k].forEach((other, i) => {
              if (!other || (i === n && side === "in")) return;
              for (const part of other.solid) here += (overlap(r, part.r) / area) * part.cost;
            });
            cost += here * weight;
          });
          if (cost < best) {
            best = cost;
            it.label!.side = side;
            it.label!.along = along;
          }
        });
      }
      it.label.lead = null;
      const weights = times.reduce((sum, { weight }, k) => sum + (shapes[k][n] ? weight : 0), 0) || 1;
      if (it.o.kind !== "text" && best / weights > 7) {
        // Nowhere beside it is clear, so set the label outside and point at it.
        for (const side of ["right", "left"] as const)
          for (const point of Array.from({ length: 12 }, (_, i) => i / 12))
            for (const drop of [0, -1.2, 1.2, -2.4, 2.4]) {
              const lead: Lead = { side, point, drop };
              let cost = (side === "left" ? 0.3 : 0) + Math.abs(drop) * 0.8;
              times.forEach(({ weight }, k) => {
                const mine = shapes[k][n];
                if (!mine) return;
                const r = leadRect(mine.px, lead, w, hh);
                const from = mine.px[Math.floor(point * (mine.px.length - 1))];
                const end = side === "right" ? r.x : r.x + w;
                let here = Math.abs(end - from[0]) * 0.012;
                for (const o of taken[k]) here += (overlap(r, o.r) / area) * 90;
                for (let q = 0.1; q < 1; q += 0.1) for (const o of taken[k]) here += overlap({ x: mix(from[0], end, q) - 5, y: mix(from[1], r.y + hh / 2, q) - 5, w: 10, h: 10 }, o.r) * 0.2;
                cost += here * weight;
              });
              if (cost < best) {
                best = cost;
                it.label.lead = lead;
              }
            }
      }
      times.forEach(({ rest }, k) => {
        const mine = shapes[k][n];
        if (!mine) return;
        const r = it.label!.lead ? leadRect(mine.px, it.label!.lead, w, hh) : beside(anchor(mine.px, mine.open, it.label!.along), it.label!.side, w, hh);
        const hit = rest ? taken[k].find((o) => overlap(r, o.r) > 0.2 * Math.min(area, o.r.w * o.r.h)) : undefined;
        if (hit) clashes.push(`the labels "${nameOf(hit.n)}" and "${nameOf(n)}" land on each other; move those objects apart or drop a label`);
        taken[k].push({ r, n });
      });
    }
    times.forEach(({ rest }, k) => {
      if (!rest) return;
      items.forEach((it, n) => {
        const under = shapes[k][n];
        if (!under || it.o.kind !== "picture") return;
        const box = bounds(under.px);
        items.forEach((top, i) => {
          const over = shapes[k][i];
          if (i <= n || !over || top.o.kind !== "picture") return;
          if (overlap(box, bounds(over.px)) > 0.7 * box.w * box.h) clashes.push(`"${top.o.id}" hides "${it.o.id}"; if that is not meant, move one of them`);
        });
      });
    });
    const last = shapes[times.findIndex((x) => x.t === resting[resting.length - 1])];
    const drawn = last?.flatMap((x) => (x ? [bounds(x.px)] : [])) ?? [];
    if (drawn.length && !block.view) {
      const all = union(drawn);
      if (H > 420 && all.h < H * 0.3 && all.w > W * 0.6) clashes.push("the drawing is a thin strip in a tall space; make things taller, or use the height to show a second part");
    }
    clashes = [...new Set(clashes)].slice(0, 4);
  };

  const drawGrid = () => {
    back.replaceChildren();
    if (!block.grid) return;
    const x0 = cx - W / 2 / unit;
    const y0 = cy - H / 2 / unit;
    const step = 110 / unit;
    for (const v of niceTicks(x0, x0 + W / unit, W / unit / step)) back.append(s("line", { x1: X(v), x2: X(v), y1: 0, y2: H, stroke: theme.line, "stroke-width": 1.5 }));
    for (const v of niceTicks(y0, y0 + H / unit, H / unit / step)) back.append(s("line", { x1: 0, x2: W, y1: Y(v), y2: Y(v), stroke: theme.line, "stroke-width": 1.5 }));
  };

  let lost = "";
  return {
    el,
    fill: true,
    ready: Promise.all(waits),
    resize(width, height) {
      W = width;
      H = height;
      set(svg, { width: W, height: H, viewBox: `0 0 ${W} ${H}` });
      aside = 0;
      frame();
      chooseSides();
      const wide = Math.max(0, ...items.map((it) => (it.label?.lead ? it.label.w : 0)));
      if (wide && !block.view) {
        aside = Math.min(W * 0.2, wide + 60);
        frame();
        chooseSides();
      }
      drawGrid();
    },
    seek(t) {
      const vars = varsAt(t);
      back.style.opacity = String(gridIn(t));
      for (const it of items) {
        const p = it.shown(t);
        const { points, open } = outline(it.o, vars, it.drawn(t));
        const px = toPx(points);
        const ok = p > 0 && px.every(([x, y]) => Number.isFinite(x + y));
        it.g.style.display = ok ? "" : "none";
        if (it.label) {
          it.label.el.style.visibility = ok ? "" : "hidden";
          it.label.line.style.display = ok && it.label.lead ? "" : "none";
        }
        if (!ok) continue;
        const lit = mix(0.28, 1, focus(t, (step) => step.highlight!.includes(it.o.id), it.from));
        it.g.setAttribute("opacity", String(Math.min(1, p) * (it.o.opacity ?? 1) * lit));
        if ("thickness" in it.o && it.o.thickness !== undefined) it.shape.setAttribute("stroke-width", thick(it, vars).toFixed(1));
        const area = bounds(px);
        if (it.o.kind === "picture") {
          const size = num(it.o.size, vars) * unit * mix(0.7, 1, p);
          const [x, y] = [X(num(it.o.position[0], vars)), Y(num(it.o.position[1], vars))];
          set(it.shape, { x: -size / 2, y: -size / 2, width: Math.max(0, size), height: Math.max(0, size) });
          it.g.setAttribute("transform", `translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${(-num(it.o.rotation, vars)).toFixed(3)})`);
        } else if (it.o.kind === "strip") {
          const o = it.o;
          const w = Math.max(0, num(o.size, vars) * unit);
          const hh = w * cellShape(o);
          const [x, y] = [X(num(o.position[0], vars)), Y(num(o.position[1], vars))];
          it.g.setAttribute("transform", `translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${(-num(o.rotation, vars)).toFixed(3)})`);
          const [from, to] = o.lit ? [num(o.lit[0], vars), num(o.lit[1], vars)] : [1, it.cells.length];
          it.cells.forEach((cell, i) => {
            const [cxAt, cyAt] = o.direction === "right" ? [w * i, 0] : [0, hh * i];
            // Cells follow one another in, so a sequence is read as one.
            const enter = Math.max(0, Math.min(1, p * (1 + it.cells.length * 0.18) - i * 0.18));
            const bright = Math.max(0, Math.min(1, i + 2 - from, to - i));
            cell.g.setAttribute("opacity", (enter * mix(0.24, 1, bright)).toFixed(3));
            set(cell.box, { x: cxAt - w / 2 + 2, y: cyAt - hh / 2 + 2, width: Math.max(0, w - 4), height: Math.max(0, hh - 4), rx: Math.min(theme.radius, w * 0.16) });
            const size = Math.min(hh * 0.58, (w * 1.55) / Math.max(1, cell.text.textContent!.length));
            set(cell.text, { x: cxAt, y: cyAt + size * 0.35, "font-size": size.toFixed(1) });
          });
        } else if (it.o.kind === "circle" && theme.stroke !== "rough") {
          const r = Math.max(0, num(it.o.radius, vars) * unit * p);
          const [x, y] = [X(num(it.o.position[0], vars)), Y(num(it.o.position[1], vars))];
          it.shape.setAttribute("d", `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`);
        } else if (it.o.kind !== "text") {
          it.shape.setAttribute("d", pen(px, !open, items.indexOf(it)));
        }
        if (it.label) {
          it.label.update(vars);
          const { lead } = it.label;
          const whole = lead ? toPx(outline(it.o, vars).points) : px;
          const r = lead ? leadRect(whole, lead, it.label.w, it.label.h) : beside(open ? anchor(toPx(outline(it.o, vars).points), true, it.label.along) : area, it.o.kind === "text" ? "in" : it.label.side, it.label.w, it.label.h);
          it.label.el.style.opacity = String(p * lit);
          if (lead) {
            const from = whole[Math.floor(lead.point * (whole.length - 1))];
            const end: P = [lead.side === "right" ? r.x + 2 : r.x + r.w - 2, r.y + r.h / 2];
            set(it.label.line, { d: `${pen([from, end], false, 3)}M${from[0]} ${from[1]}l0.01 0`, opacity: p * lit * 0.8 });
          }
          it.label.el.style.width = `${it.label.w + 1}px`;
          it.label.el.style.transform = `translate(${Math.max(0, Math.min(W - it.label.w, r.x)).toFixed(1)}px, ${Math.max(0, Math.min(H - it.label.h, r.y)).toFixed(1)}px)`;
        }
      }
      lost = items.filter((it) => it.shown(t) > 0.5 && it.o.kind === "picture" && num(it.o.size, vars) * unit < 44).map((it) => it.o.id).join(", ");
    },
    problems: () => [...(lost ? [`${lost} is too small to see; make it bigger or bring things closer together`] : []), ...clashes],
  };
};

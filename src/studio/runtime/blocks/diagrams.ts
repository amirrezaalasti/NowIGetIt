/** Charts, flow diagrams, timelines and pictures. */
import { formatNumber } from "../../expr";
import type { BlockOf } from "../../spec";
import { h, reveal, rich, s, set } from "../dom";
import { easeInOut, mix, type Ramp } from "../motion";
import { picture } from "../picture";
import type { ViewFactory } from "../view";
import { penFor, trace, type Point } from "../pen";
import { niceTicks } from "./plot";
import { basisTag } from "./words";

const SERIES = ["accent", "sky", "hot", "coral", "violet"] as const;

export const chartView: ViewFactory<"chart"> = (block, { theme, motion, start }) => {
  const el = h("div", "chart");
  el.dir = "ltr";
  const head = h("div", "chart-head");
  if (block.title) head.append(h("span", "chart-title", block.title));
  const tag = basisTag(block.basis);
  if (tag) head.append(tag);
  if (head.childNodes.length) el.append(head);
  const body = h("div", "chart-body");
  const svg = s("svg");
  body.append(svg);
  el.append(body);

  const grow = block.data.map((_, i) => motion.ramp(start + 0.25 + i * 0.09, 0.9, easeInOut));
  const axes = motion.ramp(start, 0.5);
  const focus = motion.focus((block.steps ?? []).filter((x) => x.highlight?.length), start);
  const tracks = (block.steps ?? [])
    .filter((x) => x.values)
    .map((x) => ({ to: x.values!, ramp: motion.ramp(motion.at(x.at, start), x.seconds ?? 1.2, easeInOut) }));
  const valuesAt = (t: number) =>
    block.data.map((d) => tracks.reduce((v, { to, ramp }) => (Object.hasOwn(to, d.label) ? mix(v, to[d.label], ramp(t)) : v), d.value));
  const everyValue = [...block.data.map((d) => d.value), ...tracks.flatMap((x) => Object.values(x.to))];
  const hi = Math.max(0, ...everyValue);
  const lo = Math.min(0, ...everyValue);
  // One colour unless the author asks: colour should mean something.
  const colorOf = (i: number) => theme[block.data[i].color ?? (block.kind === "donut" ? SERIES[i % SERIES.length] : "accent")];
  const show = (v: number) => `${formatNumber(v)}${block.unit ? (/^[%°]/.test(block.unit) ? block.unit : ` ${block.unit}`) : ""}`;
  let W = 0;
  let H = 0;
  const pen = penFor(theme);
  const bar = (x: number, y: number, width: number, height: number, r: number, fill: string, seed: number) =>
    theme.stroke === "rough"
      ? s("path", { d: pen([[x, y], [x + width, y], [x + width, y + height], [x, y + height]], true, seed), fill, stroke: fill, "stroke-width": 5, "stroke-linejoin": "round" })
      : s("rect", { x, y, width, height, rx: r, fill });

  const text = (content: string, x: number, y: number, anchor: string, fill: string, size = 30, weight = 500) => {
    const node = s("text", { x, y, "text-anchor": anchor, fill, "font-size": size, "font-weight": weight });
    node.textContent = content;
    return node;
  };
  const dim = (t: number, i: number) => mix(0.3, 1, focus(t, (x) => x.highlight!.includes(block.data[i].label)));

  const drawBars = (t: number) => {
    const values = valuesAt(t);
    const sideways = block.data.length > 7 || block.data.some((d) => d.label.length > 14);
    const n = block.data.length;
    if (sideways) {
      const left = Math.min(W * 0.34, 30 + Math.max(...block.data.map((d) => d.label.length)) * 16);
      const right = W - 150;
      const slot = H / n;
      const thick = Math.min(64, slot * 0.62);
      const zero = left + (-lo / (hi - lo || 1)) * (right - left);
      svg.append(s("line", { x1: zero, x2: zero, y1: 0, y2: H, stroke: theme.muted, "stroke-width": 2, opacity: axes(t) }));
      values.forEach((v, i) => {
        const g = s("g", { opacity: dim(t, i) });
        const len = ((v * grow[i](t)) / (hi - lo || 1)) * (right - left);
        const y = slot * i + (slot - thick) / 2;
        g.append(bar(Math.min(zero, zero + len), y, Math.abs(len), thick, 6, colorOf(i), i));
        g.append(text(block.data[i].label, left - 18, y + thick / 2 + 10, "end", theme.ink));
        const num = text(show(v), Math.max(zero, zero + len) + 16, y + thick / 2 + 11, "start", theme.ink, 32, 650);
        num.setAttribute("opacity", String(Math.max(0, grow[i](t) * 2 - 1)));
        g.append(num);
        svg.append(g);
      });
      return;
    }
    const base = H - 56 - (lo < 0 ? ((H - 110) * -lo) / (hi - lo) : 0);
    const scale = (H - 110) / (hi - lo || 1);
    const slot = W / n;
    const thick = Math.min(170, slot * 0.6);
    svg.append(s("line", { x1: 0, x2: W, y1: base, y2: base, stroke: theme.muted, "stroke-width": 2.5, opacity: axes(t) }));
    values.forEach((v, i) => {
      const g = s("g", { opacity: dim(t, i) });
      const len = v * scale * grow[i](t);
      const x = slot * i + (slot - thick) / 2;
      g.append(bar(x, Math.min(base, base - len), thick, Math.abs(len), 8, colorOf(i), i));
      g.append(text(block.data[i].label, x + thick / 2, H - 14, "middle", theme.ink));
      const num = text(show(v), x + thick / 2, v >= 0 ? base - len - 16 : base - len + 38, "middle", theme.ink, 34, 650);
      num.setAttribute("opacity", String(Math.max(0, grow[i](t) * 2 - 1)));
      g.append(num);
      svg.append(g);
    });
  };

  const drawLine = (t: number) => {
    const values = valuesAt(t);
    const pad = { l: 100, r: 60, t: 50, b: 62 };
    const ticks = niceTicks(lo, hi, 4);
    const top = Math.max(hi, ticks[ticks.length - 1]);
    const X = (i: number) => pad.l + (i / (values.length - 1)) * (W - pad.l - pad.r);
    const Y = (v: number) => H - pad.b - ((v - lo) / (top - lo || 1)) * (H - pad.t - pad.b);
    const frame = s("g", { opacity: axes(t) });
    for (const v of ticks) {
      frame.append(s("line", { x1: pad.l, x2: W - pad.r, y1: Y(v), y2: Y(v), stroke: v === 0 ? theme.muted : theme.line, "stroke-width": v === 0 ? 2.5 : 1.5 }));
      frame.append(text(formatNumber(v), pad.l - 18, Y(v) + 10, "end", theme.muted, 28));
    }
    const every = Math.ceil(values.length / 8);
    block.data.forEach((d, i) => {
      if (i % every === 0) frame.append(text(d.label, X(i), H - 14, "middle", theme.muted, 28));
    });
    svg.append(frame);
    const p = grow[grow.length - 1](t) * (values.length - 1);
    const whole = Math.floor(p);
    const line = values.slice(0, whole + 1).map((v, i): Point => [X(i), Y(v)]);
    if (whole < values.length - 1) line.push([X(p), Y(mix(values[whole], values[whole + 1], p - whole))]);
    svg.append(s("path", { d: pen(line), fill: "none", stroke: theme.accent, "stroke-width": 6, "stroke-linejoin": "round", "stroke-linecap": "round" }));
    values.forEach((v, i) => {
      if (i > p) return;
      const on = focus(t, (x) => x.highlight!.includes(block.data[i].label));
      const picked = block.steps?.some((x) => x.highlight?.includes(block.data[i].label));
      svg.append(s("circle", { cx: X(i), cy: Y(v), r: 9, fill: colorOf(i), stroke: theme.bg, "stroke-width": 4, opacity: mix(0.35, 1, on) }));
      if (picked || i === values.length - 1 || i === 0) svg.append(text(show(v), X(i), Y(v) - 26, i === 0 ? "start" : i === values.length - 1 ? "end" : "middle", theme.ink, 32, 650));
    });
  };

  const drawDonut = (t: number) => {
    const values = valuesAt(t);
    const total = values.reduce((a, b) => a + b, 0) || 1;
    const r = Math.min(H / 2 - 8, W * 0.25);
    const cx = r + 10;
    const cy = H / 2;
    const sweep = grow[0](t);
    let angle = -Math.PI / 2;
    values.forEach((v, i) => {
      const next = angle + (v / total) * Math.PI * 2 * sweep;
      const big = next - angle > Math.PI ? 1 : 0;
      const at = (a: number, rr: number) => `${cx + Math.cos(a) * rr} ${cy + Math.sin(a) * rr}`;
      const stop = Math.min(next, angle + Math.PI * 2 - 1e-4);
      const g = s("g", { opacity: dim(t, i) });
      g.append(s("path", { d: `M${at(angle, r)}A${r} ${r} 0 ${big} 1 ${at(stop, r)}L${at(stop, r * 0.6)}A${r * 0.6} ${r * 0.6} 0 ${big} 0 ${at(angle, r * 0.6)}Z`, fill: colorOf(i), stroke: theme.bg, "stroke-width": 5 }));
      const step = Math.min(78, H / values.length);
      const y = cy + (i - (values.length - 1) / 2) * step;
      const x = cx + r + 70;
      g.append(s("rect", { x, y: y - 17, width: 32, height: 32, rx: 8, fill: colorOf(i) }));
      g.append(text(block.data[i].label, x + 50, y + 11, "start", theme.ink, 34));
      g.append(text(block.unit ? show(v) : `${Math.round((v / total) * 100)}%`, W - 10, y + 11, "end", theme.ink, 34, 650));
      svg.append(g);
      angle = next;
    });
  };

  return {
    el,
    fill: true,
    resize() {
      W = body.clientWidth;
      H = body.clientHeight;
      set(svg, { width: W, height: H, viewBox: `0 0 ${W} ${H}` });
    },
    seek(t) {
      svg.replaceChildren();
      (block.kind === "bar" ? drawBars : block.kind === "line" ? drawLine : drawDonut)(t);
    },
    problems: () => (H < 220 ? ["the chart has too little height; give it its own region"] : []),
  };
};

type Placed = { x: number; y: number; w: number; h: number };

/** Layered layout. Returns node centres in a natural size that is scaled to fit. */
function layoutFlow(block: BlockOf<"flow">, size: Map<string, { w: number; h: number }>, across: boolean) {
  const ids = block.nodes.map((n) => n.id);
  const out = new Map<string, string[]>(ids.map((id) => [id, []]));
  block.edges.forEach((e) => out.get(e.from)?.push(e.to));
  // Edges that close a loop are drawn around the outside, not used for ranking.
  const back = new Set<string>();
  const state = new Map<string, 1 | 2>();
  const visit = (id: string) => {
    state.set(id, 1);
    for (const next of out.get(id)!) {
      if (state.get(next) === 1) back.add(`${id}>${next}`);
      else if (!state.has(next)) visit(next);
    }
    state.set(id, 2);
  };
  ids.forEach((id) => state.has(id) || visit(id));
  const forward = block.edges.filter((e) => !back.has(`${e.from}>${e.to}`));
  const rank = new Map(ids.map((id) => [id, 0]));
  for (let pass = 0; pass < ids.length; pass += 1) for (const e of forward) rank.set(e.to, Math.max(rank.get(e.to)!, rank.get(e.from)! + 1));

  // Long edges reserve a lane in each layer they pass, so they miss the nodes.
  type Cell = { id: string; w: number; h: number; order: number };
  const layers: Cell[][] = Array.from({ length: Math.max(...rank.values()) + 1 }, () => []);
  ids.forEach((id, i) => layers[rank.get(id)!].push({ id, ...size.get(id)!, order: i }));
  const chains = forward.map((e) => {
    const chain = [e.from];
    for (let r = rank.get(e.from)! + 1; r < rank.get(e.to)!; r += 1) {
      const id = `${e.from}>${e.to}#${r}`;
      layers[r].push({ id, w: across ? 10 : 40, h: across ? 40 : 10, order: 0 });
      chain.push(id);
    }
    return [...chain, e.to];
  });
  const neighbours = new Map<string, string[]>();
  chains.forEach((c) => c.slice(1).forEach((id, i) => neighbours.set(id, [...(neighbours.get(id) ?? []), c[i]])));
  layers.forEach((layer, r) => {
    if (r === 0) return;
    const pos = new Map(layers[r - 1].map((c, i) => [c.id, i]));
    const score = (c: Cell) => {
      const near = (neighbours.get(c.id) ?? []).map((n) => pos.get(n)).filter((v) => v !== undefined);
      return near.length ? near.reduce((a, b) => a + b, 0) / near.length : c.order;
    };
    const scores = new Map(layer.map((c) => [c.id, score(c)]));
    layer.sort((a, b) => scores.get(a.id)! - scores.get(b.id)!);
  });

  const alongGap = 120;
  const sideGap = 56;
  const main = (c: Cell) => (across ? c.w : c.h);
  const side = (c: Cell) => (across ? c.h : c.w);
  const depth = Math.max(...layers.map((l) => l.reduce((n, c) => n + side(c) + sideGap, -sideGap)));
  const at = new Map<string, Placed>();
  let cursor = 0;
  for (const layer of layers) {
    const thick = Math.max(...layer.map(main));
    const used = layer.reduce((n, c) => n + side(c) + sideGap, -sideGap);
    let v = (depth - used) / 2;
    for (const c of layer) {
      const mid = v + side(c) / 2;
      at.set(c.id, { x: across ? cursor + thick / 2 : mid, y: across ? mid : cursor + thick / 2, w: c.w, h: c.h });
      v += side(c) + sideGap;
    }
    cursor += thick + alongGap;
  }
  const length = cursor - alongGap;
  const loops = back.size ? 90 : 0;
  return {
    at,
    chains: new Map(forward.map((e, i) => [e, chains[i]])),
    back,
    width: across ? length : depth + loops,
    height: across ? depth + loops : length,
  };
}

export const flowView: ViewFactory<"flow"> = (block, { theme, motion, start }) => {
  const el = h("div", "flow");
  el.dir = "ltr";
  const board = h("div", "flow-board");
  const svg = s("svg");
  board.append(svg);
  el.append(board);
  const marker = `arrow-${block.id}-${Math.round(start * 1000)}`;
  const defs = s("defs");
  const head = s("marker", { id: marker, viewBox: "0 0 10 10", refX: 8.5, refY: 5, markerWidth: 5, markerHeight: 5, orient: "auto-start-reverse" });
  head.append(s("path", { d: "M0 0L10 5L0 10z", fill: theme.muted }));
  defs.append(head);
  svg.append(defs);

  const waits: Promise<void>[] = [];
  const appear = new Map<string, Ramp>();
  const starts = new Map<string, number>();
  const arrivals: Array<{ from: number; el: HTMLElement }> = [];
  const nodes = block.nodes.map((n, i) => {
    const node = h("div", "node");
    node.style.setProperty("--c", theme[n.color ?? "accent"]);
    if (n.picture) {
      const art = picture(n.picture);
      waits.push(art.ready);
      node.append(art.el);
      node.classList.add("pictured");
    }
    const label = h("div", "node-label");
    label.append(rich(n.label, theme).el);
    node.append(label);
    if (n.detail) node.append(h("div", "node-detail", n.detail));
    board.append(node);
    const from = motion.at(n.at, start + (n.at ? 0 : i * 0.16));
    starts.set(n.id, from);
    arrivals.push({ from: motion.at(n.at, start), el: node });
    appear.set(n.id, motion.ramp(from, 0.5));
    return { n, node };
  });
  const focus = motion.focus(block.steps, start);
  const edges = block.edges.map((e) => {
    const path = s("path", { fill: "none", stroke: theme.muted, "stroke-width": 4, "marker-end": `url(#${marker})`, ...(e.dashed ? { "stroke-dasharray": "12 11" } : {}) });
    svg.append(path);
    let label: HTMLElement | null = null;
    if (e.label) {
      label = h("div", "edge-label", e.label);
      board.append(label);
    }
    // An edge never shows up before both of its ends.
    const from = Math.max(motion.at(e.at, start), starts.get(e.from) ?? 0, starts.get(e.to) ?? 0);
    return { e, path, label, ramp: motion.ramp(from + 0.25, 0.5, easeInOut) };
  });
  let scale = 1;

  /** A label that wrapped leaves its box as wide as before; close the gap. */
  const tighten = () => {
    for (const { node } of nodes) {
      const label = node.querySelector<HTMLElement>(".node-label .rich")!;
      const seen = node.getBoundingClientRect().width / (node.offsetWidth || 1) || 1;
      const lines = [...label.getClientRects()];
      if (lines.length < 2) continue;
      const words = (Math.max(...lines.map((r) => r.right)) - Math.min(...lines.map((r) => r.left))) / seen;
      const rest = Math.max(0, ...[...node.querySelectorAll<HTMLElement>(".node-detail, .picture")].map((x) => (x.classList.contains("node-detail") ? x.scrollWidth : 92)));
      const style = getComputedStyle(node);
      const frame = parseFloat(style.paddingLeft) * 2 + parseFloat(style.borderLeftWidth) * 2;
      node.style.width = `${Math.ceil(Math.max(words, node.querySelector(".node-detail") ? rest : 92) + frame + 2)}px`;
    }
  };

  const place = (width: number, height: number) => {
    tighten();
    const size = new Map(nodes.map(({ n, node }) => [n.id, { w: node.offsetWidth, h: node.offsetHeight }]));
    if (block.direction === "cycle") {
      const w = Math.max(...[...size.values()].map((v) => v.w));
      const hh = Math.max(...[...size.values()].map((v) => v.h));
      const n = nodes.length;
      const rx = Math.max(((w + 110) * n) / (2 * Math.PI), w * 0.8);
      const ry = Math.min(rx, Math.max((hh + 90) * 1.1, rx * (height / width) * 1.1));
      const at = new Map(nodes.map(({ n: node }, i) => {
        const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
        return [node.id, { x: rx + w / 2 + Math.cos(a) * rx, y: ry + hh / 2 + Math.sin(a) * ry, ...size.get(node.id)! }];
      }));
      return { at, chains: null, back: new Set<string>(), width: rx * 2 + w, height: ry * 2 + hh };
    }
    const asked = layoutFlow(block, size, block.direction === "right");
    const other = layoutFlow(block, size, block.direction !== "right");
    const fit = (l: { width: number; height: number }) => Math.min(1.25, width / l.width, height / l.height);
    // Turn the diagram when the space is the wrong shape for what was asked.
    return fit(asked) < 0.72 && fit(other) > fit(asked) * 1.2 ? other : asked;
  };

  const trim = (from: Placed, toward: { x: number; y: number }, pad: number) => {
    const dx = toward.x - from.x;
    const dy = toward.y - from.y;
    const k = Math.min((from.w / 2 + pad) / Math.abs(dx || 1e-6), (from.h / 2 + pad) / Math.abs(dy || 1e-6));
    return { x: from.x + dx * Math.min(1, k), y: from.y + dy * Math.min(1, k) };
  };

  return {
    el,
    fill: true,
    ready: Promise.all(waits),
    arrivals,
    resize(width, height) {
      const l = place(width, height);
      const bounds = { w: Math.max(l.width, 1), h: Math.max(l.height, 1) };
      scale = Math.min(1.25, width / bounds.w, height / bounds.h);
      Object.assign(board.style, { width: `${bounds.w}px`, height: `${bounds.h}px`, transform: `translate(${(width - bounds.w * scale) / 2}px, ${(height - bounds.h * scale) / 2}px) scale(${scale})` });
      set(svg, { width: bounds.w, height: bounds.h, viewBox: `0 0 ${bounds.w} ${bounds.h}` });
      for (const { n, node } of nodes) {
        const at = l.at.get(n.id)!;
        node.style.left = `${at.x - at.w / 2}px`;
        node.style.top = `${at.y - at.h / 2}px`;
      }
      const bottom = Math.max(...[...l.at.values()].map((v) => v.y + v.h / 2));
      for (const { e, path, label } of edges) {
        const a = l.at.get(e.from)!;
        const b = l.at.get(e.to)!;
        let d: string;
        if (l.back.has(`${e.from}>${e.to}`)) {
          const y = bottom + 62;
          d = `M${a.x} ${a.y + a.h / 2 + 6}C${a.x} ${y + 30} ${b.x} ${y + 30} ${b.x} ${b.y + b.h / 2 + 14}`;
        } else {
          const mids = (l.chains?.get(e) ?? []).slice(1, -1).map((id) => l.at.get(id)!);
          const pts = [trim(a, mids[0] ?? b, 6), ...mids, trim(b, mids[mids.length - 1] ?? a, 12)];
          d = `M${pts[0].x} ${pts[0].y}`;
          if (pts.length === 2) d += `L${pts[1].x} ${pts[1].y}`;
          else {
            for (let i = 1; i < pts.length - 1; i += 1) {
              const end = i === pts.length - 2 ? pts[i + 1] : { x: (pts[i].x + pts[i + 1].x) / 2, y: (pts[i].y + pts[i + 1].y) / 2 };
              d += `Q${pts[i].x} ${pts[i].y} ${end.x} ${end.y}`;
            }
          }
        }
        path.setAttribute("d", d);
        trace(theme, path, edges.findIndex((x) => x.path === path));
        if (label) {
          const mid = path.getPointAtLength(path.getTotalLength() / 2);
          label.style.left = `${mid.x - label.offsetWidth / 2}px`;
          label.style.top = `${mid.y - label.offsetHeight / 2}px`;
        }
      }
    },
    seek(t) {
      const level = (id: string) => mix(0.3, 1, focus(t, (step) => step.highlight.includes(id), starts.get(id)));
      const stepping = block.steps?.some((x) => t >= motion.at(x.at, start));
      for (const { n, node } of nodes) {
        const p = appear.get(n.id)!(t);
        node.style.opacity = String(p * level(n.id));
        node.style.transform = p < 1 ? `scale(${mix(0.86, 1, p)})` : "";
        node.classList.toggle("on", Boolean(stepping) && level(n.id) > 0.8);
      }
      for (const { e, path, label, ramp } of edges) {
        const p = ramp(t) * Math.min(level(e.from), level(e.to));
        path.style.opacity = String(p);
        if (label) label.style.opacity = String(p);
      }
    },
    problems: () => (scale < 0.55 ? [`the diagram is shrunk to ${Math.round(scale * 100)}%; use fewer nodes or a bigger region`] : []),
  };
};

export const timelineView: ViewFactory<"timeline"> = (block, { theme, motion, start }) => {
  const el = h("div", "events");
  const line = h("div", "events-line");
  el.append(line);
  const grow = motion.ramp(start, 0.9, easeInOut);
  const waits: Promise<void>[] = [];
  const items = block.events.map((event, i) => {
    const item = h("div", "event");
    const when = h("div", "event-when");
    if (event.picture) {
      const art = picture(event.picture);
      waits.push(art.ready);
      when.append(art.el);
    }
    when.append(h("span", "", event.when));
    item.append(when, h("i", "event-dot"), h("div", "event-label"));
    item.lastElementChild!.append(rich(event.label, theme).el);
    el.append(item);
    return { item, ramp: motion.ramp(motion.at(event.at, start + (event.at ? 0 : 0.25 + i * 0.25)), 0.5) };
  });
  const tag = basisTag(block.basis);
  if (tag) el.append(tag);
  return {
    el,
    fill: true,
    ready: Promise.all(waits),
    resize: (width, height) => el.classList.toggle("events-down", height > width || width < block.events.length * 190),
    seek(t) {
      line.style.setProperty("--p", String(grow(t)));
      items.forEach(({ item, ramp }) => reveal(item, ramp(t)));
    },
  };
};

export const imageView: ViewFactory<"image"> = (block, { motion, start, assets }) => {
  const el = h("figure", "image");
  const frame = h("div", "image-frame");
  const img = document.createElement("img");
  // Asked for in the way the exporter will read it, or the saved copy is refused later.
  img.crossOrigin = "anonymous";
  img.alt = block.alt;
  frame.append(img);
  el.append(frame);
  if (block.credit) el.append(h("figcaption", "", block.credit));
  const src = assets[block.asset];
  let failed = !src;
  if (src) img.src = src;
  const ready = src ? img.decode().catch(() => void (failed = true)) : undefined;
  const length = Math.max(1, motion.time.duration - start);
  const move = block.motion === "none" ? () => 0 : motion.ramp(start, length, (x) => x);
  return {
    el,
    fill: true,
    ready,
    seek(t) {
      const p = move(t);
      const zoom = block.motion === "zoom-in" ? 1 + 0.09 * p : block.motion === "zoom-out" ? 1.09 - 0.09 * p : block.motion === "pan" ? 1.09 : 1;
      const x = block.motion === "pan" ? mix(-3.5, 3.5, p) : 0;
      img.style.transform = `translateX(${x.toFixed(3)}%) scale(${zoom.toFixed(4)})`;
    },
    broken: () => failed && `asset "${block.asset}" could not be loaded`,
  };
};

/**
 * Strokes. Hand-drawn themes wobble the line itself instead of filtering its
 * pixels, so it stays whole at any size, and always wobbles the same way.
 */
import type { Theme } from "./theme";

export type Point = [number, number];
export type Pen = (points: Point[], closed?: boolean, seed?: number) => string;

const path = (points: Point[], closed: boolean) => points.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("") + (closed ? "Z" : "");
const PIECE = 16;
const SIZE = 2.1;

const rough: Pen = (points, closed = false, seed = 0) => {
  const ring = closed ? [...points, points[0]] : points;
  const lengths = ring.slice(1).map((p, i) => Math.hypot(p[0] - ring[i][0], p[1] - ring[i][1]));
  const total = lengths.reduce((a, b) => a + b, 0);
  if (!Number.isFinite(total) || total < 4) return path(points, closed);
  // A closed line has to meet itself, so its waves fit a whole number of times.
  const wave = (per: number) => (closed ? (Math.max(1, Math.round(total / per)) * Math.PI * 2) / total : (Math.PI * 2) / per);
  const [slow, quick] = [wave(290), wave(118)];
  const out: Point[] = [];
  let s = 0;
  lengths.forEach((length, i) => {
    const n = Math.max(1, Math.ceil(length / PIECE));
    for (let k = i ? 1 : 0; k <= n; k += 1) {
      const p = k / n;
      const d = s + length * p;
      const dx = Math.sin(d * slow + seed * 1.7) + 0.45 * Math.sin(d * quick + seed * 3.1 + 1);
      const dy = Math.sin(d * slow + seed * 2.3 + 2.1) + 0.45 * Math.sin(d * quick + seed * 0.7 + 4);
      out.push([ring[i][0] + (ring[i + 1][0] - ring[i][0]) * p + dx * SIZE, ring[i][1] + (ring[i + 1][1] - ring[i][1]) * p + dy * SIZE]);
    }
    s += length;
  });
  if (closed) out.pop();
  return path(out, closed);
};

export const penFor = (theme: Theme): Pen => (theme.stroke === "rough" ? rough : (points, closed = false) => path(points, closed));

/** Redraws a finished path by hand. The path must be in the document. */
export function trace(theme: Theme, el: SVGPathElement, seed = 0) {
  if (theme.stroke !== "rough") return;
  const length = el.getTotalLength();
  const n = Math.max(1, Math.ceil(length / PIECE));
  el.setAttribute("d", rough(Array.from({ length: n + 1 }, (_, i): Point => { const p = el.getPointAtLength((length * i) / n); return [p.x, p.y]; }), false, seed));
}

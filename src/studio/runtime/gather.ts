/**
 * Keeps what is on screen so far in the middle, and slides as more arrives.
 * Without it, the first of three cards sits alone at the left edge.
 */
import { union, type Rect } from "./dom";
import { easeInOut, mix, type Motion } from "./motion";

export type Arrival = { from: number; box: Rect };

export function gather(motion: Motion, arrivals: Arrival[], frame: Rect): (t: number) => [number, number] {
  const times = [...new Set(arrivals.map((a) => a.from))].sort((a, b) => a - b);
  if (times.length < 2) return () => [0, 0];
  const all = union(arrivals.map((a) => a.box));
  // Once what is there spans the scene, it stays put.
  const nudge = (size: number, whole: number, from: number, start: number, room: number) => (size >= whole * 0.88 ? 0 : start + room / 2 - (from + size / 2));
  const stages = times.map((from, i) => {
    const now = union(arrivals.filter((a) => a.from <= from).map((a) => a.box));
    return { x: nudge(now.w, all.w, now.x, frame.x, frame.w), y: nudge(now.h, all.h, now.y, frame.y, frame.h), ramp: i ? motion.ramp(from, 0.7, easeInOut) : () => 1 };
  });
  return (t) => stages.reduce<[number, number]>(([x, y], stage) => { const p = stage.ramp(t); return [mix(x, stage.x, p), mix(y, stage.y, p)]; }, [0, 0]);
}

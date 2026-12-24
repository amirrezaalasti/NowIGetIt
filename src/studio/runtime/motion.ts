/**
 * Every moving thing asks for its motion here, which gives the renderer an
 * exact list of when the picture changes. Frames in between are reused instead
 * of being drawn again.
 */
import type { Vars } from "../expr";
import type { SceneTime } from "../timeline";

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const easeOut = (x: number) => 1 - Math.pow(1 - x, 3);
export const easeInOut = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
export const mix = (a: number, b: number, p: number) => a + (b - a) * p;

export type Ramp = (t: number) => number;

export class Motion {
  /** Set when something moves for as long as the scene is on screen. */
  continuous = false;
  private windows: Array<[number, number]> = [];

  constructor(readonly time: Omit<SceneTime, "start">) {}

  ramp(start: number, seconds: number, ease: Ramp = easeOut): Ramp {
    this.windows.push([start, start + seconds]);
    return (t) => ease(clamp01((t - start) / seconds));
  }

  /** Beat start; the opening beat's visuals arrive with the scene. */
  at(beat: string | undefined, fallback: number): number {
    if (!beat) return fallback;
    const i = this.time.beats.findIndex((b) => b.id === beat);
    if (i < 0) return fallback;
    return i === 0 ? Math.max(0.1, fallback) : Math.max(this.time.beats[i].start, fallback);
  }

  /** Parameter values over time, tweened at each step. */
  params(initial: Vars | undefined, steps: Array<{ at: string; params?: Vars; seconds?: number }> | undefined, start: number): (t: number) => Vars {
    const tracks = (steps ?? [])
      .filter((s) => s.params)
      .map((s) => ({ to: s.params!, ramp: this.ramp(this.at(s.at, start), s.seconds ?? 1.4, easeInOut) }));
    return (t) => {
      const now: Vars = { ...initial };
      for (const { to, ramp } of tracks) {
        const p = ramp(t);
        if (p > 0) for (const k of Object.keys(to)) now[k] = mix(now[k] ?? to[k], to[k], p);
      }
      return now;
    };
  }

  /** 0..1 emphasis for whichever step is current; 1 for everything before the first step. */
  focus<T extends { at: string }>(steps: T[] | undefined, start: number): (t: number, on: (step: T) => boolean, arrived?: number) => number {
    const tracks = (steps ?? []).map((step) => { const from = this.at(step.at, start); return { step, from, ramp: this.ramp(from, 0.45, easeInOut) }; });
    return (t, on, arrived = 0) => {
      let level = 1;
      for (const { step, from, ramp } of tracks) {
        const p = ramp(t);
        // Something that arrives after a step was not left out of it on purpose.
        if (p > 0) level = mix(level, on(step) || arrived > from + 0.01 ? 1 : 0, p);
      }
      return level;
    };
  }

  /** The next moment after `t` when a new frame is needed; `t` itself while moving. */
  nextChange(t: number): number {
    if (this.continuous) return t;
    let next = Infinity;
    for (const [a, b] of this.windows) {
      if (t >= a && t <= b) return t;
      if (a > t) next = Math.min(next, a);
    }
    return next;
  }
}

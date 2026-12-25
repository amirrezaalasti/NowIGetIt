"use client";

import { useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";
import { dotsOn, turn, type Look } from "./dots-gl";
import { dots, POSE, type FigureName } from "./figures";

export type Topic = Exclude<FigureName, "tangle">;

const LOOSEN = 900;
const PUZZLED = 2100;
const SNAP = 650;
const SETTLED = 5600;

const clamp = (v: number, low = 0, high = 1) => Math.min(high, Math.max(low, v));
const ease = (t: number) => t * t * (3 - 2 * t);
/** Goes a little too far and comes back, like a part clicking into place. */
const click = (t: number) => 1 + 2.5 * (t - 1) ** 3 + 1.5 * (t - 1) ** 2;

function look(): Look {
  const css = getComputedStyle(document.documentElement);
  const rgb = (name: string) => [1, 3, 5].map((i) => parseInt(css.getPropertyValue(name).trim().slice(i, i + 2), 16) / 255);
  return { faint: rgb("--ink-muted"), accent: rgb("--accent"), hot: rgb("--mascot-spark"), solid: document.documentElement.dataset.theme === "light" ? 1 : 0.45 };
}

type Places = {
  /** What the canvas covers. */
  hero: RefObject<HTMLElement | null>;
  canvas: RefObject<HTMLCanvasElement | null>;
  /** The empty square the drawing sits in. */
  figure: RefObject<HTMLElement | null>;
  /** The player the dots pour into, and the part of it that leans back. */
  player: RefObject<HTMLElement | null>;
  lean: RefObject<HTMLElement | null>;
};

/**
 * A tangle of dots that clicks into one drawing after another, and pours into the player on scroll.
 * `onAsked` hears which topic came of asking for the next one.
 */
export function useDots(places: Places, topics: readonly Topic[], onAsked: (topic: Topic) => void) {
  const [topic, setTopic] = useState<Topic>(topics[0]);
  const [got, setGot] = useState(false);
  const [paused, setPaused] = useState(false);
  const [failed, setFailed] = useState(false);
  const skip = useRef<() => void>(() => undefined);
  const wake = useRef<() => void>(() => undefined);
  const isPaused = useEffectEvent(() => paused);
  const tellAsked = useEffectEvent(onAsked);

  useEffect(() => {
    const [hero, canvas, figure, player, lean] = [places.hero, places.canvas, places.figure, places.player, places.lean].map((r) => r.current!) as [HTMLElement, HTMLCanvasElement, HTMLElement, HTMLElement, HTMLElement];
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const count = innerWidth < 700 ? 3200 : 6500;
    const gl = dotsOn(canvas, count);
    if (!gl) {
      setFailed(true);
      setGot(true);
      return;
    }

    const made = new Map<FigureName, Float32Array>();
    const drawing = (name: FigureName) => {
      if (!made.has(name)) made.set(name, dots(name, count));
      return made.get(name)!;
    };
    let index = 0;
    let [from, to]: [FigureName, FigureName] = ["tangle", "tangle"];
    let snapped = false;
    let inPhase = PUZZLED - 1000; // The first tangle is a short one.
    let clock = 0;
    /** Someone asked for the next step before its time. */
    let owed = false;
    let shown = 0;
    let visible = true;
    let frame = 0;
    let last = 0;
    let place: [number, number, number] = [0, 0, 1];
    let line: [number, number, number] = [0, 0, 0];
    let span: [number, number] = [0, 1];
    let left = 0;
    const pointer = { x: 9, y: 9, push: 0, want: 0 };
    let leaning = -1;
    let touched = false;
    let pace = 16;

    const morph = (a: FigureName, b: FigureName) => {
      [from, to] = [a, b];
      gl.morph(drawing(a), drawing(b));
    };
    function loosen(asked = owed) {
      index = (index + 1) % topics.length;
      if (asked) tellAsked(topics[index]);
      snapped = false;
      owed = false;
      inPhase = 0;
      morph(topics[(index + topics.length - 1) % topics.length], "tangle");
      setTopic(topics[index]);
      setGot(false);
    }
    function snap() {
      snapped = true;
      owed = false;
      inPhase = 0;
      morph("tangle", topics[index]);
      setGot(true);
    }

    function measure() {
      const top = hero.getBoundingClientRect();
      const box = figure.getBoundingClientRect();
      const edge = player.getBoundingClientRect();
      const width = Math.min(top.width, 1500);
      left = top.left + (top.width - width) / 2;
      const height = edge.top - top.top + 4;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      gl!.resize(width, height);
      place = [box.left + box.width / 2 - left, box.top + box.height / 2 - top.top, Math.min(box.width, box.height) * 0.425];
      line = [edge.left - left + 14, edge.right - left - 14, edge.top - top.top];
      // Not before the question under the drawing has had its time on screen.
      const start = Math.max(24, edge.top + scrollY - innerHeight * 0.72);
      span = [start, Math.max(start + 260, edge.top + scrollY - innerHeight * 0.45)];
      if (calm) paint(0);
      else run();
    }

    const poured = () => (calm ? 0 : clamp((scrollY - span[0]) / (span[1] - span[0])));

    const leanAt = (pour: number) => (calm || touched ? 0 : 1 - ease(pour));

    function paint(step: number) {
      const pour = poured();
      clock += step;
      shown = calm ? 1 : clamp(shown + step / 700);
      pointer.push += (pointer.want - pointer.push) * Math.min(1, step / 130);
      const t = snapped ? clamp(inPhase / SNAP) : clamp(inPhase / LOOSEN);
      const seconds = calm ? 0.9 : clock / 1000;
      gl!.draw({
        turnFrom: turn(POSE[from](seconds)),
        turnTo: turn(POSE[to](seconds)),
        mix: calm ? 1 : snapped ? click(t) : ease(t),
        loose: calm ? 0 : snapped ? 1 - ease(t) : from === to ? 1 : ease(t),
        time: seconds,
        since: snapped && !calm ? inPhase / 1000 : 9,
        pour,
        show: shown,
        place,
        line,
        pointer: [pointer.x, pointer.y, pointer.push],
      });
      const back = leanAt(pour);
      const next = leaning < 0 ? back : Math.abs(back - leaning) < 0.002 ? back : leaning + (back - leaning) * Math.min(1, step / 90);
      if (next !== leaning) {
        leaning = next;
        lean.style.transform = next ? `rotateX(${(next * 24).toFixed(2)}deg) scale(${(1 - next * 0.06).toFixed(4)})` : "";
      }
      return pour;
    }

    function tick(now: number) {
      frame = 0;
      const step = Math.min(50, now - (last || now));
      if (last) pace += (step - pace) * 0.04;
      last = now;
      if (pace > 25) {
        gl!.thin();
        pace = 16;
      }
      const pour = poured();
      // The drawing waits while it pours, so the video that starts is the one just shown.
      if (pour < 0.15 || !snapped || owed) inPhase += step;
      if (!snapped && inPhase >= (owed ? LOOSEN : PUZZLED)) snap();
      else if (snapped && (owed ? inPhase >= SNAP : inPhase >= SETTLED && !isPaused())) loosen();
      paint(step);
      const leans = leaning !== leanAt(pour);
      // Nothing moves once every dot has been poured, or after a pause has settled.
      const moves = pour < 1 && (!isPaused() || !snapped || inPhase < 1400 || owed || pour > 0);
      if (visible && !document.hidden && (moves || leans)) run();
      else last = 0;
    }
    function run() {
      if (!frame && !calm) frame = requestAnimationFrame(tick);
    }

    gl.colours(look());
    morph("tangle", "tangle");
    if (calm) {
      morph("tangle", topics[index]);
      setGot(true);
    }
    skip.current = () => {
      if (calm) {
        index = (index + 1) % topics.length;
        morph("tangle", topics[index]);
        setTopic(topics[index]);
        tellAsked(topics[index]);
        return void paint(0);
      }
      // A movement that is under way is finished first, so nothing jumps.
      if (snapped && inPhase >= SNAP) loosen(true);
      else owed = true;
      run();
    };
    wake.current = run;

    const sizes = new ResizeObserver(measure);
    for (const el of [hero, figure]) sizes.observe(el);
    const watch = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      run();
    });
    watch.observe(hero);
    const theme = new MutationObserver(() => {
      gl.colours(look());
      if (calm) paint(0);
      else run();
    });
    theme.observe(document.documentElement, { attributeFilter: ["data-theme"] });
    const stop = new AbortController();
    const on = { signal: stop.signal, passive: true };
    addEventListener("scroll", run, on);
    document.addEventListener("visibilitychange", run, on);
    addEventListener(
      "pointermove",
      (e) => {
        if (e.pointerType !== "mouse") return;
        const top = hero.getBoundingClientRect().top;
        pointer.x = (e.clientX - left - place[0]) / place[2];
        pointer.y = -(e.clientY - top - place[1]) / place[2];
        pointer.want = Math.hypot(pointer.x, pointer.y) < 1.5 ? 1 : 0;
      },
      on,
    );
    // Someone using the player wants it flat.
    for (const kind of ["pointerenter", "focusin"] as const)
      player.addEventListener(
        kind,
        () => {
          touched = true;
          run();
        },
        on,
      );
    canvas.addEventListener("webglcontextlost", () => setFailed(true), on);

    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      watch.disconnect();
      theme.disconnect();
      stop.abort();
    };
    // The places are refs and the topics a constant, so this runs once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => wake.current(), [paused]);

  return { topic, got, paused, failed, setPaused, next: () => skip.current() };
}

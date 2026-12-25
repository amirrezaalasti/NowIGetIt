/**
 * The drawings the dots on the front page settle into. Each is a list of
 * x, y, z, tint for `n` dots, in a box from -1 to 1 with y up and z towards
 * the reader. Tint runs from -1 (faint) through 0 (accent) to 1 (highlight).
 */
export type FigureName = "tangle" | "bread" | "tyre" | "crispr" | "descent";
type Dot = [x: number, y: number, z: number, tint: number];
type Random = () => number;

const TAU = Math.PI * 2;

/** The same dots on every visit. */
function random(seed: number): Random {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const spread = (r: Random, size: number) => (r() + r() + r() - 1.5) * size;

function tangle(u: number, r: Random): Dot {
  const a = u * TAU * 9;
  const swell = 0.62 + 0.2 * Math.sin(a * 0.37 + 1);
  return [
    swell * Math.sin(a * 1.13 + 0.4) * Math.cos(a * 0.31) + 0.16 * Math.sin(a * 2.7) + spread(r, 0.02),
    swell * Math.cos(a * 0.93) * Math.sin(a * 0.47 + 1.9) + 0.16 * Math.cos(a * 2.3 + 1) + spread(r, 0.02),
    swell * Math.sin(a * 0.71 + 2.2) + 0.12 * Math.sin(a * 3.1) + spread(r, 0.02),
    -0.35 + 0.35 * Math.sin(a * 0.5),
  ];
}

const BUBBLES: Array<[number, number, number]> = [
  [-0.3, 0.32, 0.13], [0.12, 0.42, 0.1], [0.38, 0.24, 0.12], [-0.02, 0.12, 0.15], [-0.42, -0.02, 0.09], [0.3, -0.1, 0.1],
  [-0.2, -0.24, 0.12], [0.1, -0.36, 0.13], [0.42, -0.4, 0.08], [-0.44, -0.44, 0.09], [-0.12, 0.56, 0.06], [0.52, 0.5, 0.06], [-0.55, 0.46, 0.06],
];
/** Half the edge of a slice, from the middle of the base round to the dip in the top. */
const HALF = [[0, -0.76], [0.6, -0.76], [0.67, -0.7], [0.67, -0.3], [0.66, 0.08], [0.74, 0.2], [0.85, 0.34], [0.87, 0.52], [0.78, 0.68], [0.6, 0.78], [0.38, 0.8], [0.16, 0.76], [0, 0.71]];
const EDGE = [...HALF, ...HALF.slice(1, -1).reverse().map(([x, y]) => [-x, y])];
/** How far round the edge each corner is, so dots can be spread evenly along it. */
const ROUND = EDGE.reduce<number[]>((all, [x, y], i) => {
  const [nx, ny] = EDGE[(i + 1) % EDGE.length];
  return [...all, all[i] + Math.hypot(nx - x, ny - y)];
}, [0]);
function crust(u: number): [number, number] {
  const at = u * ROUND[EDGE.length];
  const i = ROUND.findIndex((far) => far > at) - 1;
  const t = (at - ROUND[i]) / (ROUND[i + 1] - ROUND[i]);
  const [[ax, ay], [bx, by]] = [EDGE[i], EDGE[(i + 1) % EDGE.length]];
  return [ax + (bx - ax) * t, ay + (by - ay) * t];
}
function inSlice(x: number, y: number): boolean {
  let inside = false;
  EDGE.forEach(([ax, ay], i) => {
    const [bx, by] = EDGE[(i + 1) % EDGE.length];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  });
  return inside;
}
function bread(u: number, r: Random): Dot {
  if (u < 0.42) {
    const [x, y] = crust(r());
    const z = (r() - 0.5) * 0.42;
    return [x + spread(r, 0.03), y + spread(r, 0.03), z, 0.85 + 0.15 * r()];
  }
  const front = r() < 0.6 ? 0.21 : -0.21;
  if (u < 0.68) {
    const [bx, by, size] = BUBBLES[Math.floor(r() * BUBBLES.length)];
    const a = r() * TAU;
    return [bx + Math.cos(a) * size, by + Math.sin(a) * size, front + spread(r, 0.02), 0.1];
  }
  for (;;) {
    const [x, y] = [(r() - 0.5) * 1.8, (r() - 0.45) * 1.6];
    if (inSlice(x, y) && !BUBBLES.some(([bx, by, size]) => Math.hypot(x - bx, y - by) < size)) return [x, y, front, -0.45 + 0.2 * r()];
  }
}

function tyre(u: number, r: Random): Dot {
  const a = r() * TAU;
  const ring = (radius: number, tube: number, tint: number): Dot => {
    const b = r() * TAU;
    const at = radius + tube * Math.cos(b);
    return [at * Math.cos(a), at * Math.sin(a), tube * Math.sin(b), tint];
  };
  if (u < 0.5) return ring(0.84, 0.115, r() < 0.12 ? 0.4 : -0.05);
  if (u < 0.64) return ring(0.69, 0.022, 0.95);
  if (u < 0.7) return ring(0.085, 0.05, 0.95);
  // Spokes leave the hub at a slant and cross, as on a real wheel.
  const spoke = Math.floor(r() * 28);
  const from = (spoke / 28) * TAU;
  const to = from + (spoke % 2 ? 0.42 : -0.42);
  const t = r();
  const side = spoke % 4 < 2 ? 0.07 : -0.07;
  return [
    (1 - t) * 0.09 * Math.cos(from) + t * 0.68 * Math.cos(to),
    (1 - t) * 0.09 * Math.sin(from) + t * 0.68 * Math.sin(to),
    side * (1 - t),
    -0.3,
  ];
}

function crispr(u: number, r: Random): Dot {
  const turn = 1.55 * TAU;
  const at = (y: number, half: number) => (y * turn) / 2 + (half ? 0.78 * Math.PI : 0);
  const radius = 0.4;
  if (u < 0.6) {
    const y = r() * 2 - 1;
    const half = u < 0.3 ? 0 : 1;
    const a = at(y, half);
    return [radius * Math.cos(a) + spread(r, 0.035), y + spread(r, 0.035), radius * Math.sin(a) + spread(r, 0.035), half ? 0.02 : 0];
  }
  const rung = Math.floor(r() * 23);
  const y = -0.96 + (rung / 22) * 1.92;
  const t = r();
  const [a, b] = [at(y, 0), at(y, 1)];
  const [x0, z0, x1, z1] = [radius * Math.cos(a), radius * Math.sin(a), radius * Math.cos(b), radius * Math.sin(b)];
  // Two bases meet in the middle of each rung.
  const near = t < 0.5;
  return [x0 + (x1 - x0) * t + spread(r, 0.012), y + spread(r, 0.012), z0 + (z1 - z0) * t + spread(r, 0.012), near === (rung % 3 > 0) ? 0.95 : -0.3];
}

const height = (x: number, z: number) => 0.62 * (x * x + 0.8 * z * z) - 0.45 + 0.11 * Math.sin(3.4 * x + 0.6) * Math.cos(2.9 * z);
/** Real gradient descent on the surface that is drawn. */
const PATH = (() => {
  const steps: Array<[number, number]> = [[-0.88, 0.82]];
  for (let i = 0; i < 26; i++) {
    const [x, z] = steps[i];
    const d = 1e-3;
    steps.push([x - (0.17 * (height(x + d, z) - height(x - d, z))) / (2 * d), z - (0.17 * (height(x, z + d) - height(x, z - d))) / (2 * d)]);
  }
  return steps;
})();
function valley(u: number, r: Random): Dot {
  if (u < 0.8) {
    const line = -1 + (Math.floor(r() * 23) / 22) * 2;
    const along = r() * 2 - 1;
    const [x, z] = r() < 0.5 ? [line, along] : [along, line];
    return [x, height(x, z), z, -0.5 + 0.55 * Math.min(1, Math.max(0, height(x, z) + 0.45))];
  }
  if (u < 0.92) {
    const at = r() * (PATH.length - 1);
    const i = Math.floor(at);
    const [a, b] = [PATH[i], PATH[i + 1]];
    const [x, z] = [a[0] + (b[0] - a[0]) * (at - i), a[1] + (b[1] - a[1]) * (at - i)];
    return [x + spread(r, 0.012), height(x, z) + 0.03 + spread(r, 0.012), z + spread(r, 0.012), 1];
  }
  const [x, z] = PATH[PATH.length - 1];
  const [a, b] = [r() * TAU, Math.acos(2 * r() - 1)];
  return [x + 0.09 * Math.sin(b) * Math.cos(a), height(x, z) + 0.1 + 0.09 * Math.cos(b), z + 0.09 * Math.sin(b) * Math.sin(a), 1];
}
/** It is wider than the other drawings, so it is drawn a little smaller. */
function descent(u: number, r: Random): Dot {
  const [x, y, z, tint] = valley(u, r);
  return [x * 0.84, y * 0.84 - 0.05, z * 0.84, tint];
}

const DRAW: Record<FigureName, (u: number, r: Random) => Dot> = { tangle, bread, tyre, crispr, descent };

export function dots(name: FigureName, n: number): Float32Array {
  const r = random(7);
  const out = new Float32Array(n * 4);
  // Dots are dealt out in a scattered order, so neighbours in one drawing are not neighbours in the next.
  for (let i = 0; i < n; i++) out.set(DRAW[name]((i * 0.6180339887) % 1, r), i * 4);
  return out;
}

/** How each drawing is held: [turn, tilt, roll] in radians at time `t` in seconds. */
export const POSE: Record<FigureName, (t: number) => [number, number, number]> = {
  tangle: (t) => [t * 0.35, 0.3 * Math.sin(t * 0.4), t * 0.12],
  bread: (t) => [0.62 * Math.sin(t * 0.55), 0.14, 0.05 * Math.sin(t * 0.8)],
  tyre: (t) => [0.75 + 0.3 * Math.sin(t * 0.5), 0.16, -t * 0.7],
  crispr: (t) => [t * 0.7, 0.1, 0],
  descent: (t) => [0.5 + t * 0.22, 0.52, 0],
};

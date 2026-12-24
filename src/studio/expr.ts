/**
 * Arithmetic expressions used everywhere a video needs a number.
 *
 * Models describe quantities ("x^2 - 1", "cos(t)") and the engine computes
 * them, so a curve, its tangent and the slope printed next to it cannot
 * disagree. Nothing here touches eval().
 */

export type Vars = Record<string, number>;
export type Compiled = { src: string; names: ReadonlySet<string>; eval: (vars: Vars) => number };

const FUNCS: Record<string, (...args: number[]) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  atan2: Math.atan2,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
  sqrt: Math.sqrt,
  cbrt: Math.cbrt,
  exp: Math.exp,
  log: Math.log,
  ln: Math.log,
  log2: Math.log2,
  log10: Math.log10,
  abs: Math.abs,
  sign: Math.sign,
  min: Math.min,
  max: Math.max,
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
  pow: Math.pow,
  hypot: Math.hypot,
  radians: (d) => (d * Math.PI) / 180,
  degrees: (r) => (r * 180) / Math.PI,
  mod: (a, b) => a - b * Math.floor(a / b),
  clamp: (x, lo, hi) => Math.min(hi, Math.max(lo, x)),
  sigmoid: (x) => 1 / (1 + Math.exp(-x)),
  step: (x) => (x >= 0 ? 1 : 0),
};

/** Argument counts, where a wrong count would quietly give NaN. */
const ARITY: Record<string, [number, number]> = {
  atan2: [2, 2],
  pow: [2, 2],
  mod: [2, 2],
  clamp: [3, 3],
  min: [1, 16],
  max: [1, 16],
  hypot: [1, 16],
};

const CONSTS: Vars = { pi: Math.PI, e: Math.E, tau: Math.PI * 2 };

export const FUNCTION_NAMES = Object.keys(FUNCS);

type Tok = { k: "num"; v: number } | { k: "name"; v: string } | { k: "op"; v: string };
type Node = (vars: Vars) => number;

function tokenize(source: string): Tok[] {
  const src = source.replace(/\*\*/g, "^").replace(/[−–]/g, "-").replace(/·|×/g, "*").replace(/π/g, "pi").replace(/°/g, "");
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i += 1;
    } else if (/[0-9.]/.test(c)) {
      const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
      if (!m) throw new Error(`bad number near "${src.slice(i, i + 6)}"`);
      out.push({ k: "num", v: Number(m[0]) });
      i += m[0].length;
    } else if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!;
      out.push({ k: "name", v: m[0] });
      i += m[0].length;
    } else if ("+-*/^(),".includes(c)) {
      out.push({ k: "op", v: c });
      i += 1;
    } else {
      throw new Error(`unexpected "${c}"`);
    }
  }
  return out;
}

const cache = new Map<string, Compiled>();

export function compile(source: string | number): Compiled {
  const src = String(source);
  const hit = cache.get(src);
  if (hit) return hit;

  const toks = tokenize(src);
  const names = new Set<string>();
  let p = 0;
  const isOp = (v: string) => toks[p]?.k === "op" && toks[p].v === v;
  const expect = (v: string) => {
    if (!isOp(v)) throw new Error(`missing "${v}"`);
    p += 1;
  };

  const primary = (): Node => {
    const tok = toks[p];
    if (!tok) throw new Error("expression ends too early");
    p += 1;
    if (tok.k === "num") {
      const v = tok.v;
      const next = toks[p];
      if (next?.k === "name" || (next?.k === "op" && next.v === "(")) {
        throw new Error(`write multiplication explicitly: ${v}*${next.v}`);
      }
      return () => v;
    }
    if (tok.k === "name") {
      const name = tok.v;
      if (isOp("(")) {
        p += 1;
        const fn = Object.hasOwn(FUNCS, name) ? FUNCS[name] : undefined;
        if (!fn) throw new Error(`unknown function "${name}"`);
        const args: Node[] = [];
        if (!isOp(")")) {
          args.push(sum());
          while (isOp(",")) {
            p += 1;
            args.push(sum());
          }
        }
        expect(")");
        const [lo, hi] = ARITY[name] ?? [1, 1];
        if (args.length < lo || args.length > hi) {
          throw new Error(`${name}() takes ${lo === hi ? lo : `${lo}-${hi}`} argument(s), got ${args.length}`);
        }
        return (vars) => fn(...args.map((a) => a(vars)));
      }
      if (Object.hasOwn(CONSTS, name)) {
        // A video parameter may reuse the letter "e"; the parameter wins.
        return (vars) => (Object.hasOwn(vars, name) ? vars[name] : CONSTS[name]);
      }
      if (Object.hasOwn(FUNCS, name)) throw new Error(`"${name}" needs parentheses`);
      names.add(name);
      return (vars) => {
        if (!Object.hasOwn(vars, name)) throw new Error(`unknown name "${name}"`);
        return vars[name];
      };
    }
    if (tok.v === "(") {
      const inner = sum();
      expect(")");
      return inner;
    }
    throw new Error(`unexpected "${tok.v}"`);
  };

  // Unary minus binds looser than ^, as in maths and Python: -x^2 is -(x^2).
  const power = (): Node => {
    const base = primary();
    if (!isOp("^")) return base;
    p += 1;
    const exponent = unary();
    return (vars) => Math.pow(base(vars), exponent(vars));
  };
  const unary = (): Node => {
    if (isOp("-")) {
      p += 1;
      const inner = unary();
      return (vars) => -inner(vars);
    }
    if (isOp("+")) {
      p += 1;
      return unary();
    }
    return power();
  };
  const product = (): Node => {
    let left = unary();
    while (isOp("*") || isOp("/")) {
      const op = toks[p].v;
      p += 1;
      const a = left;
      const b = unary();
      left = op === "*" ? (vars) => a(vars) * b(vars) : (vars) => a(vars) / b(vars);
    }
    return left;
  };
  function sum(): Node {
    let left = product();
    while (isOp("+") || isOp("-")) {
      const op = toks[p].v;
      p += 1;
      const a = left;
      const b = product();
      left = op === "+" ? (vars) => a(vars) + b(vars) : (vars) => a(vars) - b(vars);
    }
    return left;
  }

  const root = sum();
  if (p !== toks.length) throw new Error(`unexpected "${toks[p].v}"`);
  const compiled: Compiled = { src, names, eval: root };
  if (cache.size > 2000) cache.clear();
  cache.set(src, compiled);
  return compiled;
}

/** Evaluate, or return `fallback` when the result is not a finite number. */
export function evaluate(source: string | number, vars: Vars, fallback = 0): number {
  if (typeof source === "number") return source;
  try {
    const v = compile(source).eval(vars);
    return Number.isFinite(v) ? v : fallback;
  } catch {
    return fallback;
  }
}

/** Free variables of an expression that are not in `known`. Throws on bad syntax. */
export function unknownNames(source: string | number, known: Iterable<string>): string[] {
  if (typeof source === "number") return [];
  const allowed = new Set(known);
  return [...compile(source).names].filter((n) => !allowed.has(n));
}

export function formatNumber(value: number, digits?: number): string {
  if (!Number.isFinite(value)) return "–";
  const text =
    digits === undefined
      ? String(Number(value.toPrecision(Math.abs(value) >= 1000 ? 6 : 3)))
      : value.toFixed(digits);
  // "-0.00" reads as a mistake on screen.
  const clean = /^-0(\.0+)?$/.test(text) ? text.slice(1) : text;
  return clean.replace("-", "−");
}

const SLOT = /\{([^{}:]+)(?::(\d))?\}/g;

/** Expressions inside a label such as "slope = {2*a:1}". */
export function templateSlots(text: string): string[] {
  return [...text.matchAll(SLOT)].map((m) => m[1].trim());
}

export function fillTemplate(text: string, vars: Vars): string {
  return text.replace(SLOT, (_all, src: string, digits?: string) =>
    formatNumber(evaluate(src.trim(), vars, Number.NaN), digits === undefined ? undefined : Number(digits)),
  );
}

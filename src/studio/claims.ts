/** Checks that a claim is true, or says plainly that nobody has checked it. */
import { compile, unknownNames, type Vars } from "./expr";
import type { Claim, VideoSpec } from "./spec";

export type ClaimStatus = "verified" | "failed" | "unconfirmed";
export type ClaimResult = { scene: string; id: string; text: string; kind: Claim["kind"]; status: ClaimStatus; detail: string };
/** Full text of each source, keyed by the id in spec.sources. */
export type SourceTexts = Record<string, string>;

const SAMPLES = 60;

/** Low-discrepancy sampling: repeatable, and covers every variable's range. */
function sample(index: number, dimension: number): number {
  const primes = [2, 3, 5, 7, 11, 13];
  const b = primes[dimension % primes.length];
  let f = 1;
  let r = 0;
  for (let i = index + 1; i > 0; i = Math.floor(i / b)) {
    f /= b;
    r += f * (i % b);
  }
  return r;
}

function holds(op: string, a: number, b: number, tolerance: number): boolean {
  const close = Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(a), Math.abs(b));
  switch (op) {
    case "=":
      return close;
    case "!=":
      return !close;
    case "<":
      return a < b;
    case "<=":
      return a <= b || close;
    case ">":
      return a > b;
    default:
      return a >= b || close;
  }
}

function checkMath(claim: Extract<Claim, { kind: "math" }>): [ClaimStatus, string] {
  const vars = Object.entries(claim.vars ?? {});
  const names = vars.map(([n]) => n);
  try {
    const missing = [...unknownNames(claim.left, names), ...unknownNames(claim.right, names)];
    if (missing.length) return ["failed", `give a range for ${[...new Set(missing)].join(", ")} in vars`];
    const left = compile(claim.left);
    const right = compile(claim.right);
    const tolerance = claim.tolerance ?? 1e-6;
    let tested = 0;
    for (let i = 0; i < (vars.length ? SAMPLES : 1); i += 1) {
      const at: Vars = Object.fromEntries(vars.map(([n, [lo, hi]], d) => [n, lo + (hi - lo) * sample(i, d)]));
      const a = left.eval(at);
      const b = right.eval(at);
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      tested += 1;
      if (!holds(claim.op, a, b, tolerance)) {
        const where = vars.length ? ` at ${Object.entries(at).map(([n, v]) => `${n}=${v.toPrecision(4)}`).join(", ")}` : "";
        return ["failed", `left is ${a.toPrecision(6)}, right is ${b.toPrecision(6)}${where}`];
      }
    }
    if (!tested) return ["failed", "neither side gives a finite number on this range"];
    return ["verified", vars.length ? `held at ${tested} sampled points` : "computed"];
  } catch (err) {
    return ["failed", (err as Error).message];
  }
}

/** Ignore what PDF extraction changes: case, spacing, quotes, dashes, hyphenated line breaks. */
export function normaliseQuote(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/\u00ad/g, "")
    .replace(/(\p{L})-\s*\n\s*(\p{L})/gu, "$1$2")
    .replace(/[“”„«»"]/g, '"')
    .replace(/[‘’‚`]/g, "'")
    .replace(/[‐-―−]/g, "-")
    .replace(/[*_#|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

const normalised = new WeakMap<SourceTexts, Record<string, string>>();
function sourceBody(sources: SourceTexts, id: string): string | undefined {
  if (!Object.hasOwn(sources, id)) return undefined;
  let memo = normalised.get(sources);
  if (!memo) normalised.set(sources, (memo = {}));
  return (memo[id] ??= normaliseQuote(sources[id]));
}

export function checkClaim(claim: Claim, sources?: SourceTexts): [ClaimStatus, string] {
  if (claim.kind === "math") return checkMath(claim);
  if (claim.kind === "general") {
    return claim.confirmed ? ["verified", "confirmed by a person"] : ["unconfirmed", "no source; needs a person to confirm"];
  }
  if (!sources) return ["unconfirmed", "source text was not loaded"];
  const body = sourceBody(sources, claim.source);
  if (body === undefined) return ["failed", `source "${claim.source}" is not attached`];
  return body.includes(normaliseQuote(claim.quote))
    ? ["verified", "quote found in the source"]
    : ["failed", "that quote is not in the source; copy the passage exactly"];
}

export function checkClaims(spec: VideoSpec, sources?: SourceTexts): ClaimResult[] {
  return spec.scenes.flatMap((scene) =>
    scene.claims.map((claim) => {
      const [status, detail] = checkClaim(claim, sources);
      return { scene: scene.id, id: claim.id, text: claim.text, kind: claim.kind, status, detail };
    }),
  );
}

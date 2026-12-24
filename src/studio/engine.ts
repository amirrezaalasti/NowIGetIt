/** The part of the engine that needs no browser: the guide, the checks and the edits. */
import { catalog } from "./catalog";
import { applyEdits, EditOp, keepConfirmations } from "./edit";
import { validate, type Report } from "./validate";

export type CheckRequest = {
  spec?: unknown;
  ops?: unknown[];
  /** Recorded length of each line, by scene/beat. */
  voice?: Record<string, { seconds: number }>;
  assets?: Record<string, string>;
  sources?: Record<string, string>;
  /** Set for edits and drafts written by a model, which may not confirm facts. */
  byModel?: boolean;
  types?: string[];
};

export const check = (r: CheckRequest, spec = r.spec): Report =>
  validate(spec, {
    assets: r.assets && Object.keys(r.assets),
    sources: r.sources,
    voice: r.voice && Object.fromEntries(Object.entries(r.voice).map(([k, v]) => [k, v.seconds])),
  });

export function edit(r: CheckRequest): Report {
  const base = check(r);
  if (!base.spec) throw new Error("the saved video is not readable");
  const ops = (r.ops ?? []).map((op, i) => {
    const parsed = EditOp.safeParse(op);
    if (parsed.success) return parsed.data;
    const issue = parsed.error.issues[0];
    throw new Error(`edit ${i + 1}: ${issue.path.join(".")} ${issue.message}`);
  });
  const next = applyEdits(base.spec, ops);
  return check(r, r.byModel ? keepConfirmations(base.spec, next) : next);
}

export const COMMANDS: Record<string, (r: CheckRequest) => object> = {
  catalog: (r) => ({ text: catalog(r.types?.length ? r.types : undefined) }),
  validate: (r) => {
    const report = check(r);
    return r.byModel && report.spec ? check(r, keepConfirmations(null, report.spec)) : report;
  },
  edit,
};

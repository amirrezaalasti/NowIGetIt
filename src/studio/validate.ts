/**
 * Everything that can be wrong with a video, found in milliseconds and before
 * any money is spent. Errors block a render; warnings are advice.
 */
import katex from "katex";
import { checkClaims, type ClaimResult, type SourceTexts } from "./claims";
import { compile, templateSlots, unknownNames, type Vars } from "./expr";
import { usesTime } from "./moving";
import { pictureCode } from "./pictures";
import { plainAdvice, termPlaces } from "./plain";
import { LAYOUTS, VideoSpec, type Block, type Scene, type VideoSpecInput } from "./spec";
import { TEX_MACROS } from "./tex";
import { faintColors } from "./themes";
import { arrivesOn, blockWindow, buildTimeline, sceneTimeline, type Timeline, type VoiceTimings } from "./timeline";

export type Issue = {
  level: "error" | "warning";
  code: string;
  scene?: string;
  block?: string;
  message: string;
  /** Where in the document, for problems with its shape. */
  path?: Array<string | number>;
};
export type Report = {
  ok: boolean;
  spec: VideoSpec | null;
  issues: Issue[];
  claims: ClaimResult[];
  timeline: Timeline | null;
};
export type ValidateOptions = {
  assets?: Iterable<string>;
  sources?: SourceTexts;
  voice?: VoiceTimings;
};

const GRAPHIC = new Set<Block["type"]>(["plot", "chart", "flow", "scene2d", "scene3d", "custom", "image", "timeline", "cards"]);
const WORDS = new Set<Block["type"]>(["text", "list"]);
export const isGraphic = (block: Pick<Block, "type">) => GRAPHIC.has(block.type);

/** Calls that make two renders of the same video differ, or reach outside it. */
const NONDETERMINISTIC =
  /\b(Math\.random|Date\.now|new Date|performance\.now|requestAnimationFrame|setTimeout|setInterval|fetch|XMLHttpRequest|WebSocket|importScripts|localStorage|document\.cookie)\b|\bimport\s*\(/;

type Push = (level: Issue["level"], code: string, message: string, block?: string) => void;

function checkTex(tex: string, push: Push, block: string) {
  try {
    katex.renderToString(tex, { throwOnError: true, strict: false, macros: { ...TEX_MACROS } });
  } catch (err) {
    push("error", "bad_tex", (err as Error).message.replace(/^KaTeX parse error: /, "KaTeX: "), block);
  }
}

function checkRichText(text: string, known: string[], push: Push, block: string) {
  const outside = text.replace(/\$([^$]+)\$/g, (_m, tex: string) => {
    checkTex(tex, push, block);
    return "";
  });
  if (outside.includes("$")) push("warning", "stray_dollar", 'a lone "$" shows as text; wrap maths as $x$', block);
  for (const src of templateSlots(outside)) checkExpr(src, known, push, block);
}

function checkExpr(src: string | number | undefined, known: string[], push: Push, block: string): boolean {
  if (src === undefined || typeof src === "number") return true;
  try {
    const missing = unknownNames(src, known);
    if (!missing.length) return true;
    push("error", "unknown_name", `"${src}" uses ${missing.join(", ")}; available here: ${known.join(", ") || "nothing"}`, block);
  } catch (err) {
    push("error", "bad_expression", `"${src}": ${(err as Error).message}`, block);
  }
  return false;
}

/** Every parameter setting the viewer will see: the start, then after each step. */
function paramStates(params: Vars | undefined, steps?: Array<{ params?: Vars }>): Vars[] {
  let now: Vars = { ...params };
  const states = [now];
  for (const step of steps ?? []) {
    if (!step.params) continue;
    now = { ...now, ...step.params };
    states.push(now);
  }
  return states;
}

function checkBlock(block: Block, scene: Scene, push: Push, options: ValidateOptions, claims: ClaimResult[]) {
  const beats = scene.beats.map((b) => b.id);
  const id = block.id;
  const needBeat = (ref: string | undefined, what: string) => {
    if (ref !== undefined && !beats.includes(ref)) {
      push("error", "unknown_beat", `${what} refers to beat "${ref}"; beats are ${beats.join(", ")}`, id);
    }
  };
  const needPicture = (emoji: string | undefined) => {
    if (emoji !== undefined && !pictureCode(emoji)) push("error", "unknown_picture", `there is no picture for "${emoji}"; use a single common emoji`, id);
  };
  needBeat(block.at, "at");
  needBeat(block.until, "until");
  if (block.until && beats.indexOf(block.until) <= beats.indexOf(arrivesOn(block, scene.beats) ?? beats[0])) {
    push("error", "bad_window", "until must be a later beat than at", id);
  }
  if ("steps" in block) for (const s of block.steps ?? []) needBeat(s.at, "a step");

  const params = "params" in block ? (block.params ?? {}) : {};
  const names = Object.keys(params);
  if ("steps" in block) {
    for (const s of block.steps ?? []) {
      if (!("params" in s) || !s.params) continue;
      const extra = Object.keys(s.params).filter((n) => !names.includes(n));
      if (extra.length) push("error", "unknown_param", `step changes ${extra.join(", ")}, which is not in params`, id);
    }
  }

  if ("basis" in block && block.basis === "sourced") {
    const claim = claims.find((c) => c.scene === scene.id && c.id === block.claim);
    if (!block.claim) push("error", "no_claim", 'basis is "sourced" but no claim is given; add a claim, or use "illustrative"', id);
    else if (!claim) push("error", "unknown_claim", `claim "${block.claim}" is not in this scene`, id);
  }

  switch (block.type) {
    case "text":
      checkRichText(block.text, [...names, "t"], push, id);
      if (block.text.length > 240) push("warning", "wordy", "over 240 characters on screen; say it in narration instead", id);
      break;
    case "list":
      block.items.forEach((item) => {
        needBeat(item.at, "an item");
        needPicture(item.picture);
        checkRichText(item.text, [], push, id);
      });
      break;
    case "cards":
      block.items.forEach((item, i) => {
        needBeat(item.at, `card ${i + 1}`);
        needPicture(item.picture);
        checkRichText(item.title, [], push, id);
        if (item.text) checkRichText(item.text, [], push, id);
      });
      for (const s of block.steps ?? []) for (const n of s.highlight) if (n > block.items.length) push("error", "unknown_card", `there is no card ${n}`, id);
      break;
    case "equation":
      block.lines.forEach((line) => {
        needBeat(line.at, "a line");
        checkTex(line.tex, push, id);
      });
      break;
    case "stat":
      needPicture(block.picture);
      if (checkExpr(block.value, [], push, id) && block.of) {
        const value = compile(block.value).eval({});
        if (value < 0 || value > block.of) push("error", "bad_value", `${value} out of ${block.of} cannot be drawn`, id);
      }
      break;
    case "plot": {
      const curves = new Map(block.curves.map((c) => [c.id, c]));
      const onCurve = (ref: string) => {
        if (!curves.has(ref)) push("error", "unknown_curve", `curve "${ref}" does not exist; curves are ${[...curves.keys()].join(", ") || "none"}`, id);
      };
      const states = paramStates(params, block.steps);
      for (const c of block.curves) {
        needBeat(c.at, `curve ${c.id}`);
        if (!checkExpr(c.expr, ["x", ...names], push, id)) continue;
        // A curve the axes never show is the most common silent mistake.
        const f = compile(c.expr);
        const [x0, x1] = block.x;
        const [y0, y1] = block.y;
        states.forEach((state, n) => {
          let seen = 0;
          for (let i = 0; i <= 80; i += 1) {
            const y = f.eval({ ...state, x: x0 + ((x1 - x0) * i) / 80 });
            if (y >= y0 && y <= y1) seen += 1;
          }
          const when = n ? ` after step ${n}` : "";
          if (!seen) push("error", "off_axes", `curve ${c.id} is never inside y ${y0}..${y1}${when}`, id);
          else if (seen < 16) push("warning", "mostly_off_axes", `curve ${c.id} is outside y ${y0}..${y1} for most of x${when}`, id);
        });
      }
      for (const p of block.points) {
        needBeat(p.at, `point ${p.id}`);
        if (p.curve) onCurve(p.curve);
        else if (p.y === undefined) push("error", "no_position", `point ${p.id} needs y or curve`, id);
        const good = checkExpr(p.x, names, push, id) && checkExpr(p.y, names, push, id);
        if (p.label) checkRichText(p.label, [...names, "x", "y"], push, id);
        const curve = p.curve ? curves.get(p.curve) : undefined;
        if (!good || (p.curve && !curve)) continue;
        try {
          for (const state of states) {
            const x = compile(p.x).eval(state);
            const y = curve ? compile(curve.expr).eval({ ...state, x }) : compile(p.y!).eval(state);
            if (x < block.x[0] || x > block.x[1] || y < block.y[0] || y > block.y[1]) {
              push("error", "off_axes", `point ${p.id} lands at (${x.toPrecision(3)}, ${y.toPrecision(3)}), outside the axes`, id);
              break;
            }
          }
        } catch {
          /* the curve's own error is already reported */
        }
      }
      for (const t of block.tangents) {
        needBeat(t.at, "a tangent");
        onCurve(t.curve);
        checkExpr(t.x, names, push, id);
        if (t.label) checkRichText(t.label, [...names, "x", "y", "slope"], push, id);
      }
      for (const a of block.areas) {
        needBeat(a.at, "an area");
        onCurve(a.curve);
        checkExpr(a.from, names, push, id);
        checkExpr(a.to, names, push, id);
        if (a.label) checkRichText(a.label, [...names, "area"], push, id);
      }
      if (!block.curves.length && !block.points.length) push("error", "empty", "a plot needs a curve or a point", id);
      break;
    }
    case "chart": {
      const labels = block.data.map((d) => d.label);
      if (new Set(labels).size !== labels.length) push("error", "duplicate_label", "chart labels must be different", id);
      for (const s of block.steps ?? []) {
        for (const l of [...(s.highlight ?? []), ...Object.keys(s.values ?? {})]) {
          if (!labels.includes(l)) push("error", "unknown_label", `"${l}" is not a label in this chart`, id);
        }
      }
      if (block.kind === "donut" && block.data.some((d) => d.value < 0)) push("error", "bad_value", "a donut cannot show negative values", id);
      break;
    }
    case "flow": {
      const nodes = block.nodes.map((n) => n.id);
      if (new Set(nodes).size !== nodes.length) push("error", "duplicate_id", "node ids must be different", id);
      block.nodes.forEach((n) => (needBeat(n.at, `node ${n.id}`), needPicture(n.picture)));
      for (const e of block.edges) {
        needBeat(e.at, "an edge");
        for (const n of [e.from, e.to]) if (!nodes.includes(n)) push("error", "unknown_node", `edge uses "${n}"; nodes are ${nodes.join(", ")}`, id);
        if (e.from === e.to) push("error", "self_edge", `edge from ${e.from} to itself cannot be drawn`, id);
      }
      for (const s of block.steps ?? []) for (const n of s.highlight) if (!nodes.includes(n)) push("error", "unknown_node", `step highlights "${n}"; nodes are ${nodes.join(", ")}`, id);
      break;
    }
    case "code": {
      const count = block.code.split("\n").length;
      if (count > 18) push("warning", "long_code", `${count} lines is hard to read in a video; aim for 18 or fewer`, id);
      for (const s of block.steps ?? []) {
        if (s.lines[1] < s.lines[0] || s.lines[1] > count) push("error", "bad_lines", `lines ${s.lines.join("-")} are not in this ${count}-line snippet`, id);
      }
      break;
    }
    case "table":
      block.rows.forEach((row, i) => {
        if (row.length !== block.columns.length) push("error", "ragged_table", `row ${i + 1} has ${row.length} cells for ${block.columns.length} columns`, id);
      });
      for (const s of block.steps ?? []) if (s.row > block.rows.length) push("error", "bad_row", `there is no row ${s.row}`, id);
      break;
    case "timeline":
      block.events.forEach((e) => (needBeat(e.at, "an event"), needPicture(e.picture)));
      break;
    case "image":
      if (options.assets && ![...options.assets].includes(block.asset)) push("error", "unknown_asset", `asset "${block.asset}" has not been uploaded`, id);
      break;
    case "scene2d": {
      const ids = block.objects.map((o) => o.id);
      if (new Set(ids).size !== ids.length) push("error", "duplicate_id", "object ids must be different", id);
      const known = [...names, "t"];
      const check = (v: string | number | undefined, extra: string[] = []) => checkExpr(v, [...known, ...extra], push, id);
      for (const s of block.steps ?? []) for (const n of s.highlight ?? []) if (!ids.includes(n)) push("error", "unknown_object", `step highlights "${n}"; objects are ${ids.join(", ")}`, id);
      for (const o of block.objects) {
        needBeat(o.at, `object ${o.id}`);
        needBeat(o.until, `object ${o.id}`);
        if ("thickness" in o) check(o.thickness);
        [...o.position, o.rotation].forEach((v) => check(v));
        if (o.label) checkRichText(o.label, known, push, id);
        if (o.kind === "picture") {
          needPicture(o.picture);
          check(o.size);
        }
        else if (o.kind === "circle") check(o.radius);
        else if (o.kind === "box") o.size.forEach((v) => check(v));
        else if (o.kind === "polygon") o.points.flat().forEach((v) => check(v));
        else if (o.kind === "line" || o.kind === "arrow") o.to.forEach((v) => check(v));
        else if (o.kind === "angle") [o.from, o.to, o.radius].forEach((v) => check(v));
        else if (o.kind === "text") checkRichText(o.text, known, push, id);
        else if (o.kind === "strip") [o.size, ...(o.lit ?? [])].forEach((v) => check(v));
        else {
          [o.x, o.y].forEach((v) => check(v, ["u"]));
          o.u.forEach((v) => check(v));
        }
      }
      break;
    }
    case "scene3d": {
      const ids = block.objects.map((o) => o.id);
      if (new Set(ids).size !== ids.length) push("error", "duplicate_id", "object ids must be different", id);
      const known = [...names, "t"];
      const check = (v: string | number | undefined, extra: string[] = []) => checkExpr(v, [...known, ...extra], push, id);
      for (const o of block.objects) {
        needBeat(o.at, `object ${o.id}`);
        o.position?.forEach((v) => check(v));
        o.rotation?.forEach((v) => check(v));
        if (o.label) checkRichText(o.label, known, push, id);
        if (o.kind === "arrow") o.to.forEach((v) => check(v));
        else if (o.kind === "box" || o.kind === "plane") o.size.forEach((v) => check(v));
        else if (o.kind === "sphere") check(o.radius);
        else if (o.kind === "cylinder" || o.kind === "cone") [o.radius, o.height].forEach((v) => check(v));
        else if (o.kind === "torus") [o.radius, o.tube].forEach((v) => check(v));
        else if (o.kind === "curve") {
          [o.x, o.y, o.z].forEach((v) => check(v, ["u"]));
          o.u.forEach((v) => check(v));
        } else if (o.kind === "parametric") [o.x, o.y, o.z].forEach((v) => check(v, ["u", "v"]));
        else if (o.kind === "surface" && check(o.z, ["x", "y"])) {
          const f = compile(o.z);
          let finite = 0;
          for (let i = 0; i <= 8; i += 1)
            for (let j = 0; j <= 8; j += 1)
              if (Number.isFinite(f.eval({ ...params, t: 0, x: o.x[0] + ((o.x[1] - o.x[0]) * i) / 8, y: o.y[0] + ((o.y[1] - o.y[0]) * j) / 8 }))) finite += 1;
          if (finite < 41) push("error", "undefined_surface", `surface ${o.id} is undefined on most of its range`, id);
        }
      }
      break;
    }
    case "custom": {
      const banned = NONDETERMINISTIC.exec(block.code);
      if (banned) push("error", "not_repeatable", `custom code may not use ${banned[0]}; draw everything from seek(t)`, id);
      try {
        // Parses without running. The code only ever runs in a sandboxed frame.
        new Function("root", "width", "height", "colors", "beats", "THREE", block.code);
      } catch (err) {
        push("error", "bad_code", (err as Error).message, id);
      }
      if (!/\bseek\b/.test(block.code)) push("error", "no_seek", "custom code must return { seek(t) {} }", id);
      break;
    }
  }
}

/** Seconds at which something on screen changes, for the pacing check. */
function changeTimes(scene: Scene, time: ReturnType<typeof sceneTimeline>): { at: number[]; continuous: boolean } {
  const beatStart = new Map(time.beats.map((b) => [b.id, b.start]));
  const at: number[] = [0];
  let continuous = false;
  const add = (ref?: string) => {
    if (ref && beatStart.has(ref)) at.push(beatStart.get(ref)!);
  };
  for (const block of scene.blocks) {
    at.push(...blockWindow(block, time));
    if (block.type === "custom" || (block.type === "image" && block.motion !== "none")) continuous = true;
    if (block.type === "scene2d" && usesTime(block.objects)) continuous = true;
    if (block.type === "scene3d" && (block.camera.spin || usesTime(block.objects))) continuous = true;
    const nested = JSON.stringify(block).matchAll(/"at":"([^"]+)"/g);
    for (const m of nested) add(m[1]);
  }
  return { at: at.sort((a, b) => a - b), continuous };
}

const BIG_NUMBER = /(?<![\w.])\d[\d,]*(?:\.\d+)?\s?(?:%|percent|million|billion|trillion)|(?<![\w.])(?:1[5-9]|20)\d\d(?![\w.])|(?<![\w.])\d{1,3}(?:,\d{3})+/gi;

function checkScene(scene: Scene, push: Push, options: ValidateOptions, claims: ClaimResult[]) {
  const dup = (ids: string[], what: string) => {
    const twice = ids.find((v, i) => ids.indexOf(v) !== i);
    if (twice) push("error", "duplicate_id", `two ${what} are called "${twice}"`);
  };
  dup(scene.beats.map((b) => b.id), "beats");
  dup(scene.blocks.map((b) => b.id), "blocks");
  dup(scene.claims.map((c) => c.id), "claims");

  const regions: readonly string[] = LAYOUTS[scene.layout];
  const time = sceneTimeline(scene, options.voice);
  for (const block of scene.blocks) {
    if (block.region && !regions.includes(block.region)) {
      push("error", "unknown_region", `layout "${scene.layout}" has regions ${regions.join(", ")}, not "${block.region}"`, block.id);
    } else if (!block.region && regions.length > 1) {
      push("error", "no_region", `say which region: ${regions.join(", ")}`, block.id);
    }
    checkBlock(block, scene, push, options, claims);
  }

  for (const region of regions) {
    const here = scene.blocks.filter((b) => (b.region ?? regions[0]) === region);
    const graphics = here.filter(isGraphic);
    for (let i = 0; i < graphics.length; i += 1) {
      for (let j = i + 1; j < graphics.length; j += 1) {
        const [a0, a1] = blockWindow(graphics[i], time);
        const [b0, b1] = blockWindow(graphics[j], time);
        if (a0 < b1 && b0 < a1) {
          push("warning", "crowded", `${graphics[i].id} and ${graphics[j].id} share region "${region}" at the same time; use another region, or until/at to swap them`, graphics[j].id);
        }
      }
    }
    if (regions.length > 1 && !here.length && scene.blocks.length) push("warning", "empty_region", `region "${region}" is empty`);
  }
  if (!scene.blocks.length && scene.layout !== "title") push("error", "no_picture", "nothing is on screen; add a block or use the title layout");

  const { at, continuous } = changeTimes(scene, time);
  if (!continuous && scene.blocks.length) {
    const marks = [...at, time.duration];
    for (let i = 1; i < marks.length; i += 1) {
      if (marks[i] - marks[i - 1] > 11) {
        push("warning", "still_picture", `nothing changes on screen for ${Math.round(marks[i] - marks[i - 1])}s; reveal or step something`);
        break;
      }
    }
  }
  for (const beat of scene.beats) {
    if (beat.say.split(/\s+/).length > 55) push("warning", "long_beat", `beat ${beat.id} is ${beat.say.split(/\s+/).length} words; split it so the picture can follow`);
  }

  const backed = JSON.stringify(scene.claims);
  const loose = [...new Set(scene.beats.flatMap((b) => b.say.match(BIG_NUMBER) ?? []))].filter((n) => !backed.includes(n.replace(/\s?(%|percent)$/i, "").trim()));
  if (loose.length) push("warning", "unbacked_number", `${loose.slice(0, 4).join(", ")} is stated without a claim behind it`);
}

function structureIssues(raw: unknown, error: { issues: ReadonlyArray<{ path: PropertyKey[]; message: string }> }): Issue[] {
  const scenes = (raw as { scenes?: Array<{ id?: string; blocks?: Array<{ id?: string }> }> })?.scenes;
  return error.issues.slice(0, 40).map((issue) => {
    const [head, si, part, bi, ...rest] = issue.path;
    const scene = head === "scenes" && typeof si === "number" ? scenes?.[si] : undefined;
    const block = part === "blocks" && typeof bi === "number" ? scene?.blocks?.[bi] : undefined;
    const where = block ? rest : scene ? issue.path.slice(2) : issue.path;
    return {
      level: "error",
      code: "shape",
      scene: scene?.id ?? (scene ? `#${String(si)}` : undefined),
      block: block?.id,
      path: issue.path.map((x) => (typeof x === "number" ? x : String(x))),
      message: `${where.length ? `${where.map(String).join(".")}: ` : ""}${issue.message}`,
    };
  });
}

export function validate(raw: VideoSpecInput | unknown, options: ValidateOptions = {}): Report {
  const parsed = VideoSpec.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, spec: null, issues: structureIssues(raw, parsed.error), claims: [], timeline: null };
  }
  const spec = parsed.data;
  const issues: Issue[] = [];
  const claims = checkClaims(spec, options.sources);
  const ids = spec.scenes.map((s) => s.id);
  const twice = ids.find((v, i) => ids.indexOf(v) !== i);
  if (twice) issues.push({ level: "error", code: "duplicate_id", message: `two scenes are called "${twice}"` });

  for (const scene of spec.scenes) {
    checkScene(scene, (level, code, message, block) => issues.push({ level, code, scene: scene.id, block, message }), options, claims);
  }
  for (const { color, ratio } of spec.colors ? faintColors(spec) : []) {
    issues.push({ level: "warning", code: "faint_color", message: `colour "${color}" is hard to read on this background (contrast ${ratio.toFixed(1)})` });
  }
  if (spec.level === "everyone") {
    spec.scenes.forEach((scene, i) => plainAdvice(spec, i).forEach((a) => issues.push({ level: "warning", code: a.code, scene: scene.id, message: a.message })));
  }
  const spokenTerms = new Set(termPlaces(spec).map((x) => x.term));
  for (const scene of spec.scenes) {
    const here = termPlaces(spec).filter((x) => x.scene === scene.id);
    if (here.length > 3) issues.push({ level: "warning", code: "many_terms", scene: scene.id, message: `${here.length} new words at once (${here.map((x) => x.term).join(", ")}); only 3 meanings fit, so spread them over scenes` });
  }
  // One scene of plain words can be a rest; more of them is a slide deck.
  const wordy = spec.scenes.filter((s) => s.layout !== "title" && s.blocks.length > 0 && s.blocks.every((b) => WORDS.has(b.type)));
  if (wordy.length > Math.floor(spec.scenes.length / 5))
    for (const s of wordy) issues.push({ level: "warning", code: "words_only", scene: s.id, message: "only words on screen; draw it instead, as you would sketch it on paper (scene2d, flow, cards, plot, stat with of)" });
  for (const { term } of spec.terms) if (!spokenTerms.has(term)) issues.push({ level: "warning", code: "unused_term", message: `"${term}" is in terms but never spoken` });
  for (const c of claims) {
    if (c.status === "failed") issues.push({ level: "error", code: "false_claim", scene: c.scene, message: `claim ${c.id} ("${c.text}"): ${c.detail}` });
    if (c.status === "unconfirmed") issues.push({ level: "warning", code: "unconfirmed_claim", scene: c.scene, message: `claim ${c.id} ("${c.text}"): ${c.detail}` });
  }
  const seen = new Set<string>();
  const unique = issues.filter((i) => {
    const key = [i.code, i.scene, i.block, i.message].join("|");
    return seen.has(key) ? false : (seen.add(key), true);
  });
  return {
    ok: !unique.some((i) => i.level === "error"),
    spec,
    issues: unique.sort((a, b) => (a.level === b.level ? 0 : a.level === "error" ? -1 : 1)),
    claims,
    timeline: buildTimeline(spec, options.voice),
  };
}

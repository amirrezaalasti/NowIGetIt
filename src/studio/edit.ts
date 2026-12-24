/**
 * Small edits instead of whole-document rewrites. A fix to one label costs a
 * few dozen tokens, and scenes nobody touched keep their rendered clips.
 */
import { z } from "zod";
import { Beat, Block, Claim, Scene, VideoSpec } from "./spec";

const SceneId = z.string().min(1);
const Meta = VideoSpec.omit({ scenes: true, version: true }).partial();

export const EditOp = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("set_meta"), meta: z.record(z.string(), z.unknown()).describe("title, question, takeaway, language, theme, aspect, captions, voice, sources") }),
  z.strictObject({ op: z.literal("put_scene"), scene: Scene, before: SceneId.optional().describe("only for a new scene") }),
  z.strictObject({ op: z.literal("remove_scene"), scene: SceneId }),
  z.strictObject({ op: z.literal("move_scene"), scene: SceneId, before: SceneId.nullable().describe("null = last") }),
  z.strictObject({ op: z.literal("set_scene"), scene: SceneId, title: z.string().max(80).optional(), layout: Scene.shape.layout.unwrap().optional() }),
  z.strictObject({ op: z.literal("put_block"), scene: SceneId, block: Block }),
  z.strictObject({ op: z.literal("remove_block"), scene: SceneId, block: z.string() }),
  z.strictObject({ op: z.literal("put_beats"), scene: SceneId, beats: z.array(Beat).min(1).max(8) }),
  z.strictObject({ op: z.literal("say"), scene: SceneId, beat: z.string(), say: z.string().max(600) }),
  z.strictObject({ op: z.literal("put_claim"), scene: SceneId, claim: Claim }),
  z.strictObject({ op: z.literal("remove_claim"), scene: SceneId, claim: z.string() }),
  z.strictObject({ op: z.literal("confirm_claim"), scene: SceneId, claim: z.string(), confirmed: z.boolean() }),
]);
export type EditOp = z.infer<typeof EditOp>;

function put<T extends { id: string }>(list: T[], item: T): T[] {
  const i = list.findIndex((x) => x.id === item.id);
  return i < 0 ? [...list, item] : list.map((x, n) => (n === i ? item : x));
}

/**
 * Only a person can confirm a fact. Whatever a model writes, a claim stays
 * confirmed only if a person already confirmed that same sentence.
 */
export function keepConfirmations(before: VideoSpec | null, after: VideoSpec): VideoSpec {
  const agreed = new Set(before?.scenes.flatMap((s) => s.claims.flatMap((c) => (c.kind === "general" && c.confirmed ? [c.text] : []))) ?? []);
  return {
    ...after,
    scenes: after.scenes.map((s) => ({ ...s, claims: s.claims.map((c) => (c.kind === "general" ? { ...c, confirmed: agreed.has(c.text) } : c)) })),
  };
}

/** Applies every op or none: throws without changing `spec`. */
export function applyEdits(spec: VideoSpec, ops: EditOp[]): VideoSpec {
  let next = spec;
  const edit = (id: string, change: (scene: Scene) => Scene) => {
    if (!next.scenes.some((s) => s.id === id)) {
      throw new Error(`no scene "${id}"; scenes are ${next.scenes.map((s) => s.id).join(", ")}`);
    }
    next = { ...next, scenes: next.scenes.map((s) => (s.id === id ? change(s) : s)) };
  };
  const without = <T extends { id: string }>(list: T[], id: string, what: string): T[] => {
    if (!list.some((x) => x.id === id)) throw new Error(`no ${what} "${id}"; there is ${list.map((x) => x.id).join(", ") || "none"}`);
    return list.filter((x) => x.id !== id);
  };

  for (const op of ops) {
    switch (op.op) {
      case "set_meta":
        // Defaults belong to new videos: here they would reset fields nobody mentioned.
        next = { ...next, ...Object.fromEntries(Object.entries(Meta.strict().parse(op.meta)).filter(([k]) => Object.hasOwn(op.meta, k))) };
        break;
      case "put_scene": {
        const exists = next.scenes.some((s) => s.id === op.scene.id);
        const at = op.before ? next.scenes.findIndex((s) => s.id === op.before) : -1;
        next = {
          ...next,
          scenes: exists || at < 0 ? put(next.scenes, op.scene) : [...next.scenes.slice(0, at), op.scene, ...next.scenes.slice(at)],
        };
        break;
      }
      case "remove_scene":
        next = { ...next, scenes: without(next.scenes, op.scene, "scene") };
        if (!next.scenes.length) throw new Error("a video needs at least one scene");
        break;
      case "move_scene": {
        const moving = next.scenes.find((s) => s.id === op.scene);
        const rest = without(next.scenes, op.scene, "scene");
        const at = op.before === null ? rest.length : rest.findIndex((s) => s.id === op.before);
        if (at < 0) throw new Error(`no scene "${op.before}"`);
        next = { ...next, scenes: [...rest.slice(0, at), moving!, ...rest.slice(at)] };
        break;
      }
      case "set_scene":
        edit(op.scene, (s) => ({ ...s, title: op.title ?? s.title, layout: op.layout ?? s.layout }));
        break;
      case "put_block":
        edit(op.scene, (s) => ({ ...s, blocks: put(s.blocks, op.block) }));
        break;
      case "remove_block":
        edit(op.scene, (s) => ({ ...s, blocks: without(s.blocks, op.block, "block") }));
        break;
      case "put_beats":
        edit(op.scene, (s) => ({ ...s, beats: op.beats }));
        break;
      case "say":
        edit(op.scene, (s) => {
          if (!s.beats.some((b) => b.id === op.beat)) throw new Error(`no beat "${op.beat}"; beats are ${s.beats.map((b) => b.id).join(", ")}`);
          return { ...s, beats: s.beats.map((b) => (b.id === op.beat ? { ...b, say: op.say } : b)) };
        });
        break;
      case "put_claim":
        edit(op.scene, (s) => ({ ...s, claims: put(s.claims, op.claim) }));
        break;
      case "confirm_claim":
        edit(op.scene, (s) => {
          const claim = s.claims.find((c) => c.id === op.claim);
          if (claim?.kind !== "general") throw new Error(`"${op.claim}" is not a claim that needs a person; maths and quotes are checked automatically`);
          return { ...s, claims: put(s.claims, { ...claim, confirmed: op.confirmed }) };
        });
        break;
      case "remove_claim":
        edit(op.scene, (s) => ({ ...s, claims: without(s.claims, op.claim, "claim") }));
        break;
    }
  }
  return next;
}

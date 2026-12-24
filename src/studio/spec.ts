/**
 * The video document. This schema is the single source of truth: the web editor,
 * the MCP tools, the renderer and the authoring prompt all read it.
 *
 * Two rules shape it:
 *  - Models choose *what* to show, never *where* in pixels or *when* in seconds.
 *    Blocks go in named regions and are timed to narration beats.
 *  - Colours are roles, not hex values, so every scene looks like one video.
 */
import { z } from "zod";

export const SPEC_VERSION = 1;

export const COLORS = ["ink", "muted", "accent", "hot", "sky", "coral", "violet"] as const;
export type ColorName = (typeof COLORS)[number];

export const THEMES = ["night", "paper", "blueprint", "chalk", "playground", "storybook", "swiss", "arcade", "clear"] as const;
/** Who the video is for. Decides how plain the words must be. */
export const LEVELS = ["everyone", "student", "expert"] as const;
export const ASPECTS = ["16:9", "9:16", "1:1"] as const;

/** Regions each layout offers. */
export const LAYOUTS = {
  title: ["main"],
  focus: ["main"],
  split: ["left", "right"],
  "wide-left": ["left", "right"],
  "wide-right": ["left", "right"],
  stack: ["top", "bottom"],
  grid: ["a", "b", "c", "d"],
} as const satisfies Record<string, readonly string[]>;
export type LayoutName = keyof typeof LAYOUTS;

const Id = z
  .string()
  .regex(/^[a-z][a-z0-9_-]{0,39}$/, "use a short lowercase id such as intro or beat-2");
const Color = z.enum(COLORS);
const Expr = z.string().min(1).max(240);
const Num = z.union([z.number(), Expr]).describe("number or expression");
const Vec = z.tuple([Num, Num, Num]);
const Range = z
  .tuple([z.number(), z.number()])
  .refine(([a, b]) => b > a, "range must go from low to high");
const Params = z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]*$/), z.number());
const At = Id.describe("beat id");
const Seconds = z.number().min(0.1).max(12);
const Picture = z.string().min(1).max(24).describe("one emoji; drawn as a colour illustration");
const Vec2 = z.tuple([Num, Num]);

const base = {
  id: Id,
  region: z.string().optional().describe("region of the scene layout"),
  at: At.optional().describe("beat when it appears (default: first beat)"),
  until: At.optional().describe("beat when it leaves"),
};

const paramStep = z.strictObject({ at: At, params: Params, seconds: Seconds.optional() });

const Text = z.strictObject({
  ...base,
  type: z.literal("text"),
  text: z.string().min(1).max(600).describe("**bold**, *em*, `code`, $tex$, {expr:digits}"),
  style: z.enum(["lead", "body", "note", "quote"]).default("body"),
  align: z.enum(["start", "center"]).default("start"),
  color: Color.optional(),
  params: Params.optional(),
  steps: z.array(paramStep).max(8).optional(),
});

const List = z.strictObject({
  ...base,
  type: z.literal("list"),
  ordered: z.boolean().default(false),
  items: z.array(z.strictObject({ text: z.string().min(1).max(200), picture: Picture.optional(), at: At.optional() })).min(1).max(7),
});

const Cards = z.strictObject({
  ...base,
  type: z.literal("cards"),
  numbered: z.boolean().default(false).describe("true for steps to follow in order"),
  items: z
    .array(
      z.strictObject({
        title: z.string().min(1).max(48),
        text: z.string().max(120).optional(),
        picture: Picture.optional(),
        color: Color.optional(),
        at: At.optional(),
      }),
    )
    .min(2)
    .max(6),
  steps: z.array(z.strictObject({ at: At, highlight: z.array(z.number().int().min(1)).min(1).describe("card numbers, from 1") })).max(8).optional(),
});

const Equation = z.strictObject({
  ...base,
  type: z.literal("equation"),
  lines: z
    .array(
      z.strictObject({
        tex: z.string().min(1).max(400).describe("KaTeX. Colour a term with \\accent{x}, \\hot{x}, \\sky{x}…"),
        note: z.string().max(120).optional(),
        at: At.optional(),
      }),
    )
    .min(1)
    .max(6),
});

const Plot = z.strictObject({
  ...base,
  type: z.literal("plot"),
  x: Range,
  y: Range,
  xLabel: z.string().max(40).optional(),
  yLabel: z.string().max(40).optional(),
  params: Params.optional(),
  curves: z
    .array(
      z.strictObject({
        id: Id,
        expr: Expr.describe("y as a function of x and params"),
        color: Color.default("accent"),
        label: z.string().max(60).optional(),
        dashed: z.boolean().optional(),
        at: At.optional(),
      }),
    )
    .max(5)
    .default([]),
  points: z
    .array(
      z.strictObject({
        id: Id,
        x: Num,
        y: Num.optional(),
        curve: Id.optional().describe("sit on this curve instead of giving y"),
        color: Color.default("hot"),
        label: z.string().max(60).optional().describe("may contain {expr:digits}; x and y are the point"),
        guides: z.boolean().optional().describe("dashed lines to both axes"),
        at: At.optional(),
      }),
    )
    .max(8)
    .default([]),
  tangents: z
    .array(
      z.strictObject({
        curve: Id,
        x: Num,
        color: Color.default("hot"),
        label: z.string().max(60).optional().describe("may use {slope:digits}"),
        at: At.optional(),
      }),
    )
    .max(3)
    .default([]),
  areas: z
    .array(
      z.strictObject({
        curve: Id,
        from: Num,
        to: Num,
        color: Color.default("sky"),
        label: z.string().max(60).optional().describe("may use {area:digits}"),
        at: At.optional(),
      }),
    )
    .max(3)
    .default([]),
  steps: z.array(paramStep).max(10).optional().describe("tween params at a beat"),
});

export const BASIS = ["sourced", "computed", "illustrative"] as const;
const Basis = z
  .enum(BASIS)
  .describe("sourced = backed by a claim; computed = follows from the maths shown; illustrative = made up to explain, and labelled so on screen");

const Chart = z.strictObject({
  ...base,
  type: z.literal("chart"),
  kind: z.enum(["bar", "line", "donut"]).default("bar"),
  title: z.string().max(80).optional(),
  unit: z.string().max(12).optional(),
  data: z
    .array(z.strictObject({ label: z.string().min(1).max(28), value: z.number(), color: Color.optional() }))
    .min(2)
    .max(12),
  basis: Basis,
  claim: Id.optional(),
  steps: z
    .array(
      z.strictObject({
        at: At,
        highlight: z.array(z.string()).optional().describe("labels to keep bright"),
        values: z.record(z.string(), z.number()).optional().describe("new values by label"),
        seconds: Seconds.optional(),
      }),
    )
    .max(8)
    .optional(),
});

const Flow = z.strictObject({
  ...base,
  type: z.literal("flow"),
  direction: z.enum(["right", "down", "cycle"]).default("right"),
  nodes: z
    .array(
      z.strictObject({
        id: Id,
        label: z.string().min(1).max(40),
        detail: z.string().max(60).optional(),
        picture: Picture.optional(),
        color: Color.optional(),
        at: At.optional(),
      }),
    )
    .min(2)
    .max(10),
  edges: z
    .array(
      z.strictObject({
        from: Id,
        to: Id,
        label: z.string().max(28).optional(),
        dashed: z.boolean().optional(),
        at: At.optional(),
      }),
    )
    .max(16)
    .default([]),
  steps: z.array(z.strictObject({ at: At, highlight: z.array(Id) })).max(10).optional(),
});

const Code = z.strictObject({
  ...base,
  type: z.literal("code"),
  language: z.string().max(20).default("text"),
  code: z.string().min(1).max(1600),
  steps: z
    .array(z.strictObject({ at: At, lines: z.tuple([z.number().int().min(1), z.number().int().min(1)]) }))
    .max(10)
    .optional(),
});

const Table = z.strictObject({
  ...base,
  type: z.literal("table"),
  columns: z.array(z.string().max(32)).min(2).max(6),
  rows: z.array(z.array(z.union([z.string().max(80), z.number()]))).min(1).max(8),
  basis: Basis.optional(),
  claim: Id.optional(),
  steps: z.array(z.strictObject({ at: At, row: z.number().int().min(1) })).max(8).optional(),
});

const Stat = z.strictObject({
  ...base,
  type: z.literal("stat"),
  value: Num,
  digits: z.number().int().min(0).max(4).default(0),
  prefix: z.string().max(8).optional(),
  suffix: z.string().max(16).optional(),
  label: z.string().min(1).max(90),
  color: Color.default("accent"),
  picture: Picture.optional(),
  of: z.number().int().min(2).max(100).optional().describe("draw value out of this many, e.g. 3 of 10 people"),
  basis: Basis,
  claim: Id.optional(),
});

const Timeline = z.strictObject({
  ...base,
  type: z.literal("timeline"),
  events: z
    .array(
      z.strictObject({
        when: z.string().min(1).max(20),
        label: z.string().min(1).max(60),
        picture: Picture.optional(),
        at: At.optional(),
      }),
    )
    .min(2)
    .max(7),
  basis: Basis.optional(),
  claim: Id.optional(),
});

const Image = z.strictObject({
  ...base,
  type: z.literal("image"),
  asset: Id.describe("id of an uploaded asset"),
  alt: z.string().min(3).max(200),
  credit: z.string().max(120).optional(),
  motion: z.enum(["none", "zoom-in", "zoom-out", "pan"]).default("none"),
});

const flat = {
  id: Id,
  position: Vec2.default([0, 0]).describe("[x, y], y is up; expressions may use params and t (seconds)"),
  rotation: Num.optional().describe("degrees, anticlockwise"),
  color: Color.default("accent"),
  fill: z.enum(["soft", "solid", "none"]).default("soft"),
  opacity: z.number().min(0.05).max(1).optional(),
  label: z.string().max(60).optional().describe("placed for you; may contain {expr:digits}"),
  at: At.optional(),
  until: At.optional(),
};
const Thick = Num.optional().describe("stroke width in units, for tubes, rings and roads");
const Object2D = z.discriminatedUnion("kind", [
  z.strictObject({ ...flat, kind: z.literal("picture"), picture: Picture, size: Num.default(1).describe("height in units") }),
  z.strictObject({ ...flat, kind: z.literal("circle"), radius: Num.default(0.5), thickness: Thick }),
  z.strictObject({ ...flat, kind: z.literal("box"), size: Vec2.default([1, 1]), thickness: Thick }),
  z.strictObject({ ...flat, kind: z.literal("polygon"), points: z.array(Vec2).min(3).max(12).describe("relative to position") }),
  z.strictObject({ ...flat, kind: z.literal("line"), to: Vec2, dashed: z.boolean().optional(), thickness: Thick }),
  z.strictObject({ ...flat, kind: z.literal("arrow"), to: Vec2.describe("tip; position is the tail"), dashed: z.boolean().optional() }),
  z.strictObject({
    ...flat,
    kind: z.literal("curve"),
    x: Expr,
    y: Expr,
    u: z.tuple([Num, Num]).describe("range of u; the end may use params to draw it progressively"),
    dashed: z.boolean().optional(),
    thickness: Thick,
  }),
  z.strictObject({
    ...flat,
    kind: z.literal("strip"),
    cells: z.union([z.string().min(1).max(24), z.array(z.union([z.string().max(12), z.number()])).min(1).max(24)]).describe("a string gives one cell per character"),
    size: Num.default(1).describe("cell width; position is the centre of cell 1"),
    direction: z.enum(["right", "down"]).default("right"),
    lit: z.tuple([Num, Num]).optional().describe("first and last cell to keep bright, from 1"),
  }),
  z.strictObject({ ...flat, kind: z.literal("angle"), from: Num, to: Num.describe("degrees"), radius: Num.default(0.6) }),
  z.strictObject({ ...flat, kind: z.literal("text"), text: z.string().min(1).max(80), size: z.number().min(0.5).max(3).default(1) }),
]);
export type Object2D = z.infer<typeof Object2D>;

const Scene2D = z.strictObject({
  ...base,
  type: z.literal("scene2d"),
  view: z.strictObject({ x: Range, y: Range }).optional().describe("leave out to frame everything automatically"),
  grid: z.boolean().default(false),
  params: Params.optional(),
  objects: z.array(Object2D).min(1).max(40),
  steps: z.array(z.strictObject({ at: At, params: Params.optional(), seconds: Seconds.optional(), highlight: z.array(Id).min(1).optional().describe("object ids to keep bright") })).max(10).optional(),
});

const obj = {
  id: Id,
  color: Color.default("accent"),
  opacity: z.number().min(0.05).max(1).optional(),
  label: z.string().max(60).optional(),
  position: Vec.optional().describe("[x, y, z], z is up; expressions may use params and t (seconds)"),
  rotation: Vec.optional().describe("degrees about x, y, z"),
  at: At.optional(),
};
const Object3D = z.discriminatedUnion("kind", [
  z.strictObject({ ...obj, kind: z.literal("sphere"), radius: Num.default(1) }),
  z.strictObject({ ...obj, kind: z.literal("box"), size: Vec.default([1, 1, 1]) }),
  z.strictObject({ ...obj, kind: z.literal("cylinder"), radius: Num.default(1), height: Num.default(2) }),
  z.strictObject({ ...obj, kind: z.literal("cone"), radius: Num.default(1), height: Num.default(2) }),
  z.strictObject({ ...obj, kind: z.literal("torus"), radius: Num.default(1), tube: Num.default(0.25) }),
  z.strictObject({ ...obj, kind: z.literal("plane"), size: z.tuple([Num, Num]).default([4, 4]) }),
  z.strictObject({ ...obj, kind: z.literal("arrow"), to: Vec.describe("tip; position is the tail") }),
  z.strictObject({
    ...obj,
    kind: z.literal("curve"),
    x: Expr,
    y: Expr,
    z: Expr,
    u: z.tuple([Num, Num]).describe("range of u; the end may use params to draw it progressively"),
    thickness: z.number().min(0.005).max(0.5).optional(),
  }),
  z.strictObject({
    ...obj,
    kind: z.literal("surface"),
    z: Expr.describe("height as a function of x and y"),
    x: Range,
    y: Range,
    shade: z.enum(["height", "flat"]).default("height"),
  }),
  z.strictObject({
    ...obj,
    kind: z.literal("parametric"),
    x: Expr,
    y: Expr,
    z: Expr,
    u: Range,
    v: Range,
  }),
  z.strictObject({
    ...obj,
    kind: z.literal("points"),
    points: z.array(z.tuple([z.number(), z.number(), z.number()])).min(1).max(400),
    size: z.number().min(0.01).max(1).default(0.08),
  }),
]);
export type Object3D = z.infer<typeof Object3D>;

const cameraFields = {
  azimuth: z.number().describe("degrees around the z axis"),
  elevation: z.number().min(-89).max(89),
  distance: z.number().min(1).max(200),
  target: z.tuple([z.number(), z.number(), z.number()]),
};
const Scene3D = z.strictObject({
  ...base,
  type: z.literal("scene3d"),
  camera: z.strictObject({
    azimuth: cameraFields.azimuth.default(35),
    elevation: cameraFields.elevation.default(25),
    distance: cameraFields.distance.optional().describe("leave out to frame everything automatically"),
    target: cameraFields.target.optional().describe("leave out to look at the middle of the scene"),
    spin: z.number().min(-60).max(60).default(0).describe("degrees per second"),
  }).prefault({}),
  axes: z
    .strictObject({ size: z.number().min(0.5).max(50), labels: z.tuple([z.string(), z.string(), z.string()]).optional() })
    .optional(),
  floor: z.boolean().default(false).describe("faint grid at z = 0"),
  params: Params.optional(),
  objects: z.array(Object3D).min(1).max(24),
  steps: z
    .array(
      z.strictObject({
        at: At,
        params: Params.optional(),
        camera: z
          .strictObject({
            azimuth: cameraFields.azimuth.optional(),
            elevation: cameraFields.elevation.optional(),
            distance: cameraFields.distance.optional(),
            target: cameraFields.target.optional(),
          })
          .optional(),
        seconds: Seconds.optional(),
      }),
    )
    .max(10)
    .optional(),
});

const Custom = z.strictObject({
  ...base,
  type: z.literal("custom"),
  description: z.string().min(10).max(300).describe("what a viewer sees; used for review and as alt text"),
  uses: z.array(z.enum(["three"])).default([]),
  code: z
    .string()
    .min(40)
    .max(40_000)
    .describe("JS body. Gets (root, width, height, colors, beats, THREE); must return { seek(t) {} }"),
});

export const Block = z.discriminatedUnion("type", [
  Text,
  List,
  Cards,
  Equation,
  Plot,
  Chart,
  Flow,
  Code,
  Table,
  Stat,
  Timeline,
  Image,
  Scene2D,
  Scene3D,
  Custom,
]);
export type Block = z.infer<typeof Block>;
export type BlockType = Block["type"];
export type BlockOf<T extends BlockType> = Extract<Block, { type: T }>;
export const BLOCK_TYPES = Block.options.map((o) => o.shape.type.value) as BlockType[];

export const Beat = z.strictObject({
  id: Id,
  say: z.string().max(600).describe("narration for this beat; empty for a silent beat"),
  hold: z.number().min(0).max(10).optional().describe("extra seconds of quiet after the line"),
});
export type Beat = z.infer<typeof Beat>;

export const Claim = z.discriminatedUnion("kind", [
  z.strictObject({
    id: Id,
    kind: z.literal("math"),
    text: z.string().min(3).max(300),
    left: Expr,
    op: z.enum(["=", "<", "<=", ">", ">=", "!="]).default("="),
    right: Expr,
    vars: z.record(z.string(), Range).optional().describe("free variables and the range they must hold on"),
    tolerance: z.number().min(0).max(1).optional().describe("relative, default 1e-6"),
  }),
  z.strictObject({
    id: Id,
    kind: z.literal("source"),
    text: z.string().min(3).max(300),
    source: z.string().min(1).describe("id in sources[]"),
    quote: z.string().min(12).max(600).describe("copied word for word from the source"),
  }),
  z.strictObject({
    id: Id,
    kind: z.literal("general"),
    text: z.string().min(3).max(300).describe("textbook knowledge with no source attached; a person must confirm it"),
    confirmed: z.boolean().default(false),
  }),
]);
export type Claim = z.infer<typeof Claim>;

export const Scene = z.strictObject({
  id: Id,
  title: z.string().max(80).default(""),
  layout: z.enum(Object.keys(LAYOUTS) as [LayoutName, ...LayoutName[]]).default("focus"),
  beats: z.array(Beat).min(1).max(8),
  blocks: z.array(Block).max(8).default([]),
  claims: z.array(Claim).max(12).default([]),
});
export type Scene = z.infer<typeof Scene>;

export const VideoSpec = z.strictObject({
  version: z.literal(SPEC_VERSION).default(SPEC_VERSION),
  title: z.string().min(1).max(120),
  question: z.string().max(240).default("").describe("the one question this video answers"),
  takeaway: z.string().max(300).default(""),
  language: z.string().min(2).max(16).default("en"),
  level: z.enum(LEVELS).default("everyone").describe("who it is for"),
  theme: z.enum(THEMES).default("night"),
  colors: z
    .partialRecord(z.enum([...COLORS, "bg"]), z.string().regex(/^#[0-9a-fA-F]{6}$/, "use a colour like #1b6fb5"))
    .optional()
    .describe("brand colours that replace the theme's own"),
  terms: z
    .array(z.strictObject({ term: z.string().min(2).max(40), meaning: z.string().min(3).max(90) }))
    .max(16)
    .default([])
    .describe("hard words; each is explained on screen when first spoken"),
  aspect: z.enum(ASPECTS).default("16:9"),
  captions: z.boolean().default(true),
  voice: z.string().max(64).default("").describe("narrator voice id; empty means a silent video"),
  sources: z.array(z.strictObject({ id: z.string().min(1).max(64), title: z.string().min(1).max(200) })).max(6).default([]),
  scenes: z.array(Scene).min(1).max(24),
});
export type VideoSpec = z.infer<typeof VideoSpec>;
/** What an author writes: defaults may be left out. */
export type VideoSpecInput = z.input<typeof VideoSpec>;

export function specJsonSchema(): unknown {
  return z.toJSONSchema(VideoSpec, { io: "input" });
}

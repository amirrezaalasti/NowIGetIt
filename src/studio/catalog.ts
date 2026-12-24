/**
 * What a model reads before writing a video. Kept short on purpose: it is sent
 * with every authoring request, and it never changes between requests so
 * providers can cache it.
 */
import { FUNCTION_NAMES } from "./expr";
import { COLORS, LAYOUTS, THEMES, type BlockType } from "./spec";
import { THEME_INFO } from "./themes";

const BLOCKS: Record<BlockType, { use: string; example: object }> = {
  text: {
    use: "Words on screen. Short. style: lead | body | note | quote.",
    example: { id: "idea", type: "text", style: "lead", text: "Follow the slope **downhill**." },
  },
  list: {
    use: "Up to 7 short points. Give each item its own `at` so it lands with the narration.",
    example: { id: "steps", type: "list", ordered: true, items: [{ text: "Measure the slope", at: "b1" }, { text: "Step against it", at: "b2" }] },
  },
  cards: {
    use: "2-6 big picture cards: steps to follow (numbered), things to compare, parts of a whole. highlight takes card numbers from 1.",
    example: { id: "tea", type: "cards", numbered: true, items: [{ title: "Boil water", picture: "🫖" }, { title: "Add the leaves", text: "One spoon per cup", picture: "🍃", at: "b2" }], steps: [{ at: "b2", highlight: [2] }] },
  },
  equation: {
    use: "KaTeX, revealed line by line. Colour terms with \\accent{} \\hot{} \\sky{} \\coral{} \\violet{} to match the picture.",
    example: { id: "rule", type: "equation", lines: [{ tex: "x_{n+1} = x_n - \\hot{\\eta}\\, f'(x_n)" }, { tex: "f'(x) = 2x", at: "b2" }] },
  },
  plot: {
    use: "y = f(x). Points, tangents and areas sit on curves by id, and labels compute their own numbers: {x:1} {y:1} {slope:2} {area:2}. Move things by tweening params in steps.",
    example: {
      id: "bowl", type: "plot", x: [-3, 3], y: [-1, 9], params: { a: 2.6 },
      curves: [{ id: "f", expr: "x^2", label: "$f(x)=x^2$" }],
      points: [{ id: "p", curve: "f", x: "a", label: "x = {x:1}" }],
      tangents: [{ curve: "f", x: "a", label: "slope {slope:1}", at: "b2" }],
      steps: [{ at: "b3", params: { a: 0.4 }, seconds: 2 }],
    },
  },
  chart: {
    use: "Real quantities by category: bar | line | donut. basis is required. If you do not have a source, use basis illustrative; the chart then says so on screen.",
    example: { id: "cost", type: "chart", kind: "bar", basis: "illustrative", data: [{ label: "Linear", value: 1000 }, { label: "Binary", value: 10 }], steps: [{ at: "b2", highlight: ["Binary"] }] },
  },
  flow: {
    use: "Boxes and arrows, laid out for you: right | down | cycle. Highlight nodes as you talk about them.",
    example: { id: "loop", type: "flow", direction: "right", nodes: [{ id: "in", label: "Letter", picture: "✉️" }, { id: "net", label: "Post office" }, { id: "out", label: "Friend", at: "b2" }], edges: [{ from: "in", to: "net" }, { from: "net", to: "out" }], steps: [{ at: "b2", highlight: ["out"] }] },
  },
  code: {
    use: "Up to 18 lines, with line ranges lit in turn.",
    example: { id: "src", type: "code", language: "python", code: "lo, hi = 0, len(a)\nwhile lo < hi:\n    mid = (lo + hi) // 2", steps: [{ at: "b2", lines: [2, 3] }] },
  },
  table: {
    use: "Up to 6 columns by 8 rows. Highlight one row at a time.",
    example: { id: "t", type: "table", columns: ["n", "steps"], rows: [[8, 3], [1024, 10]], basis: "computed", steps: [{ at: "b2", row: 2 }] },
  },
  stat: {
    use: "One big number that counts up. value may be an expression. Add of to show it as value out of that many pictures or dots, which people grasp faster than a percentage.",
    example: { id: "big", type: "stat", value: 3, of: 10, picture: "🧑", label: "people in this example are left-handed", basis: "illustrative" },
  },
  timeline: {
    use: "Dated events in order. Dates need a claim.",
    example: { id: "hist", type: "timeline", basis: "sourced", claim: "c1", events: [{ when: "1687", label: "Principia" }, { when: "1915", label: "General relativity", at: "b2" }] },
  },
  image: {
    use: "An uploaded picture by asset id. Never invent asset ids.",
    example: { id: "photo", type: "image", asset: "microscope", alt: "Onion cells under a microscope", motion: "zoom-in" },
  },
  scene2d: {
    use: `A flat drawing in your own units, y up, framed automatically. The best block for showing how something works: act the story out, and make things move by changing params in steps. Later objects are drawn on top. Every number may be an expression in params and t (seconds on screen).
  All kinds: id, position [x,y] (default 0,0), rotation in degrees, color, fill soft|solid|none, opacity, label, at, until. Then:
  picture{picture,size} circle{radius,thickness} box{size:[w,h],thickness} polygon{points relative to position} line{to,thickness,dashed} arrow{to,dashed} curve{x,y in u,u:[from,to],thickness} angle{from,to in degrees,radius} text{text,size 0.5-3}
  strip{cells,size,direction right|down,lit:[first,last]}: a row of cells for letters, bits, words or an array. Cell k is centred at x + (k-1)*size, so pointers can follow it; lit keeps cells first..last bright.
  thickness is in units: a circle with fill none and thickness 0.3 is a tyre, a thick curve is a hose. Steps take params, highlight (object ids), or both.
  Labels are placed for you and stay on one side, so do not stop two labelled things on the same spot. Fill the frame: a drawing about as tall as it is wide reads better than a thin line.`,
    example: {
      id: "fall", type: "scene2d", params: { h: 3 },
      objects: [
        { id: "ground", kind: "line", position: [-2, 0], to: [3, 0], color: "muted" },
        { id: "apple", kind: "picture", picture: "🍎", size: 0.7, position: [0, "h + 0.35"] },
        { id: "pull", kind: "arrow", position: [0.8, "h + 0.6"], to: [0.8, "h - 0.4"], color: "coral", label: "gravity", at: "b2" },
      ],
      steps: [{ at: "b2", params: { h: 0 }, highlight: ["apple", "pull"], seconds: 1.2 }],
    },
  },
  scene3d: {
    use: "A lit 3D world, z up. Kinds: sphere{radius} box{size:[x,y,z]} cylinder{radius,height} cone{radius,height} torus{radius,tube} plane{size:[w,h]} arrow{to} curve{x,y,z in u,u,thickness} surface{z of x and y,x,y} parametric{x,y,z in u and v,u,v} points{points,size}. Positions and sizes take expressions in params and t (seconds on screen), so cos(t) makes an orbit. The camera frames everything by itself; set azimuth and elevation, move it in steps, or give it spin.",
    example: {
      id: "saddle", type: "scene3d", camera: { azimuth: 40, elevation: 28 }, axes: { size: 2.6 }, params: { k: 0 },
      objects: [
        { id: "s", kind: "surface", z: "0.3*(x^2 - y^2)", x: [-2, 2], y: [-2, 2], color: "sky" },
        { id: "ball", kind: "sphere", radius: 0.14, color: "hot", position: ["k", 0, "0.3*k^2 + 0.14"], label: "you are here" },
      ],
      steps: [{ at: "b2", params: { k: 1.6 }, camera: { azimuth: 80 }, seconds: 2.5 }],
    },
  },
  custom: {
    use: "Only when no block above can draw it. JS body receiving (root, width, height, colors, beats, THREE) that returns { seek(t) {} }. Draw purely from t, seconds since it appeared. beats maps beat id to seconds. No timers, randomness or network. Set uses: [\"three\"] to get THREE.",
    example: {
      id: "wave", type: "custom", description: "A sine wave travelling to the right",
      code: "const c = document.createElement('canvas'); c.width = width; c.height = height; root.append(c); const g = c.getContext('2d'); return { seek(t) { g.clearRect(0, 0, width, height); g.strokeStyle = colors.accent; g.lineWidth = 6; g.beginPath(); for (let x = 0; x <= width; x += 4) g.lineTo(x, height / 2 + Math.sin(x / 80 - t * 2) * height / 4); g.stroke(); } };",
    },
  },
};

const RULES = `A video is one JSON object. You choose what appears and when; the engine does layout, motion, timing and all arithmetic.

{ "title", "question", "takeaway", "language", "level": everyone|student|expert, "terms": [{term,meaning}], "theme": <name>, "aspect": 16:9|9:16|1:1, "captions": true, "sources": [{id,title}], "scenes": [...] }
scene = { "id", "title", "layout", "beats": [{ "id", "say", "hold"? }], "blocks": [...], "claims": [...] }
Ids only have to differ within their scene. "hold" adds silent seconds after a beat. Leave out "voice" unless you were given one.
Length comes from the narration: 130 words is about one minute.

Layouts and their regions: ${Object.entries(LAYOUTS).map(([k, v]) => `${k}(${v.join(",")})`).join(" ")}.
The title layout is a big centred opening or closing; it needs no blocks. focus gives one block the whole screen and is the usual choice.
Every block has "id" and "type", plus "region" when the layout has more than one, "at" (beat it appears on; default first) and "until" (beat it leaves on). Items, nodes, lines and objects can have their own "at"; without one they come with the block. What is on screen stays centred as more arrives. Two blocks in one region can swap: the first ends "until": "b3", the second starts "at": "b3".
Colours are roles: ${COLORS.join(", ")}. Give one quantity the same colour everywhere.
Themes: ${THEMES.map((t) => `${t} (${THEME_INFO[t].mood})`).join("; ")}. Match the subject and the audience.
"picture" is always one emoji, drawn as a colour illustration. If no emoji is the thing itself, do not use a lookalike (a spoon is not a tyre lever): build it in scene2d from shapes, or leave the picture out.
Expressions: + - * / ^ ( ), ${FUNCTION_NAMES.join(" ")}, pi, e, tau. Write 2*x, not 2x. Angles are radians.

Teaching
- One idea per scene. Start from something concrete, then name it.
- Narration explains why; the screen shows it. Do not print the narration.
- Draw the thing instead of listing words about it. Ask what you would sketch on paper: a hash table is a strip with one lit cell and an arrow into it; light scattering is arrows leaving a dot. A scene with only text or list is rarely right.
- 2-4 beats per scene, each 1-2 spoken sentences. Something must change on screen in every beat.
- Put formulas in words when spoken ("x squared"), and in TeX on screen.

Level decides the words, never the truth. Any subject can be made for any level.
- everyone: no background assumed, age 12 and up. Sentences under 16 words, everyday words, "you". Build on one familiar thing (a queue, a kitchen, a crowd), show it acting, and map each part of it to the real idea; say where the comparison stops working. Prefer scene2d that moves; then cards, flow with pictures, stat with of. Do not end on a bare list. No equation unless each line has a note in plain words. Put every unavoidable hard word in "terms": its meaning appears under the title from the beat that first speaks it (that exact word, or its plural) to the end of the scene. At most 3 new words in one scene.
- student: knows the basics. Name things properly, show one worked example, then the general rule.
- expert: be precise and brief. State assumptions, use notation, spend the time on what is surprising.
- How-to topics (cooking, repairs, travel): say what is needed, then numbered cards or scene2d for each step, then the usual mistake and how to notice it is done.

Truth
- Never state a number you did not compute or read. Prefer expressions and {slots} so the engine computes it.
- Each scene lists the facts it relies on in "claims":
  { "id", "kind": "math", "text", "left", "op": "=", "right", "vars": { "x": [-2, 2] } }  checked numerically
  { "id", "kind": "source", "text", "source": "<sources id>", "quote": "<exact words>" }  checked against the document
  { "id", "kind": "general", "text" }  shown to a person to confirm
- Text on screen says the same as the narration in fewer words. It never adds a fact or makes one stronger: "better than violet" must not become "best".
- A wrong claim blocks the render. If unsure, say less.`;

export function catalog(types?: string[]): string {
  const wanted = types?.length ? types.filter((t): t is BlockType => Object.hasOwn(BLOCKS, t)) : (Object.keys(BLOCKS) as BlockType[]);
  const blocks = wanted.map((t) => `${t}: ${BLOCKS[t].use}\n  ${JSON.stringify(BLOCKS[t].example)}`).join("\n");
  return types?.length ? blocks : `${RULES}\n\nBlocks\n${blocks}`;
}

export const BLOCK_EXAMPLES = Object.fromEntries(Object.entries(BLOCKS).map(([k, v]) => [k, v.example])) as Record<BlockType, object>;

import assert from "node:assert/strict";
import { test } from "node:test";
import { BLOCK_EXAMPLES, catalog } from "../catalog";
import { applyEdits, EditOp } from "../edit";
import crispr from "../examples/crispr.json";
import everyday from "../examples/everyday.json";
import gradient from "../examples/gradient-descent.json";
import sink from "../examples/kitchen-sink.json";
import tyre from "../examples/tyre.json";
import { evaluate, fillTemplate, formatNumber, unknownNames } from "../expr";
import { pictureCode } from "../pictures";
import { readingGrade, syllables, termPlaces } from "../plain";
import { BLOCK_TYPES, THEMES, VideoSpec, specJsonSchema, type Block, type VideoSpecInput } from "../spec";
import { contrast, faintColors, themeOf } from "../themes";
import { arrivesOn, buildTimeline, captionChunks, toSrt } from "../timeline";
import { validate } from "../validate";

const video = (blocks: unknown[], more: object = {}, scene: object = {}): unknown => ({
  title: "Test",
  level: "student",
  ...more,
  scenes: [{ id: "one", title: "One", beats: [{ id: "b1", say: "First we look." }, { id: "b2", say: "Then it moves." }, { id: "b3", say: "Then it stops." }], blocks, ...scene }],
});
const codes = (raw: unknown, options = {}) => validate(raw, options).issues.map((i) => i.code);

test("expressions follow school rules", () => {
  assert.equal(evaluate("-x^2", { x: 3 }), -9);
  assert.equal(evaluate("2^3^2", {}), 512);
  assert.equal(evaluate("-2^-1", {}), -0.5);
  assert.equal(evaluate("2*-3", {}), -6);
  assert.ok(Math.abs(evaluate("sin(pi/2) + log2(8)", {}) - 4) < 1e-12);
  assert.deepEqual(unknownNames("a*x + b", ["x", "a"]), ["b"]);
  for (const bad of ["2x", "x +", "constructor", "x.y", "alert(1)", "(1"]) assert.throws(() => assert.deepEqual(unknownNames(bad, ["x"]), []), bad);
  assert.equal(fillTemplate("x = {x:1}", { x: 2.46 }), "x = 2.5");
  assert.equal(formatNumber(-0.0001, 1), "0.0");
});

test("every catalogue example and sample video is valid", () => {
  for (const type of BLOCK_TYPES) {
    const block = BLOCK_EXAMPLES[type] as Block;
    const claims = "claim" in block && block.claim ? [{ id: block.claim, kind: "general", text: "a fact", confirmed: true }] : [];
    const errors = validate(video([block], {}, { claims }), { assets: ["microscope"] }).issues.filter((i) => i.level === "error");
    assert.deepEqual(errors, [], type);
  }
  for (const raw of [everyday, gradient, sink, tyre, crispr]) assert.deepEqual(validate(raw).issues.filter((i) => i.level === "error"), [], raw.title);
  assert.ok(catalog().length < 14_000, "the authoring guide is sent with every request, so it stays short");
  assert.equal((specJsonSchema() as { type: string }).type, "object");
});

test("mistakes a model makes are caught with a usable message", () => {
  const plot = (over: object) => ({ id: "p", type: "plot", x: [0, 1], y: [0, 1], curves: [{ id: "f", expr: "x" }], ...over });
  assert.ok(codes(video([plot({ curves: [{ id: "f", expr: "x + 50" }] })])).includes("off_axes"));
  assert.ok(codes(video([plot({ curves: [{ id: "f", expr: "k*x" }] })])).includes("unknown_name"));
  assert.ok(codes(video([plot({ points: [{ id: "a", curve: "g", x: 0.5 }] })])).includes("unknown_curve"));
  assert.ok(codes(video([{ id: "t", type: "text", text: "hi", at: "b9" }])).includes("unknown_beat"));
  assert.ok(codes(video([{ id: "t", type: "text", text: "hi", region: "left" }])).includes("unknown_region"));
  assert.ok(codes(video([{ id: "s", type: "stat", value: 5, label: "x", basis: "sourced" }])).includes("no_claim"));
  assert.ok(codes(video([{ id: "s", type: "stat", value: 12, of: 10, label: "x", basis: "computed" }])).includes("bad_value"));
  assert.ok(codes(video([{ id: "e", type: "equation", lines: [{ tex: "\\frac{1}" }] }])).includes("bad_tex"));
  assert.ok(codes(video([{ id: "c", type: "cards", items: [{ title: "a", picture: "bread" }, { title: "b" }] }])).includes("unknown_picture"));
  assert.ok(codes(video([{ id: "c", type: "custom", description: "random dots everywhere", code: "return { seek(t) { root.style.left = Math.random() + 'px'; } };" }])).includes("not_repeatable"));
  assert.ok(codes(video([])).includes("no_picture"));
  assert.ok(codes(video([{ id: "t", type: "text", text: "hi" }], {}, { beats: [{ id: "b1", say: "In 1912, 45% of ships sank." }] })).includes("unbacked_number"));
  const shape = validate(video([{ id: "t", type: "text", words: "hi" }]));
  assert.equal(shape.ok, false);
  assert.equal(shape.issues[0].block, "t");
});

test("claims are checked, not trusted", () => {
  const claim = (c: object, sources?: Record<string, string>) =>
    validate(video([{ id: "t", type: "text", text: "hi" }], { sources: [{ id: "doc", title: "Doc" }] }, { claims: [{ id: "c", text: "a claim", ...c }] }), { sources }).claims[0].status;
  assert.equal(claim({ kind: "math", left: "sin(x)^2 + cos(x)^2", right: "1", vars: { x: [-5, 5] } }), "verified");
  assert.equal(claim({ kind: "math", left: "(a+b)^2", right: "a^2 + b^2", vars: { a: [1, 2], b: [1, 2] } }), "failed");
  const doc = { doc: "Bread rises because yeast gives off carbon\n dioxide \u2013 a gas." };
  assert.equal(claim({ kind: "source", source: "doc", quote: "yeast gives off carbon dioxide - a gas" }, doc), "verified");
  assert.equal(claim({ kind: "source", source: "doc", quote: "yeast gives off pure oxygen" }, doc), "failed");
  assert.equal(claim({ kind: "general" }), "unconfirmed");
  assert.equal(claim({ kind: "general", confirmed: true }), "verified");
});

test("a video for everyone is held to plain words", () => {
  const hard = "The mitochondrial phosphorylation machinery facilitates adenosine triphosphate biosynthesis via chemiosmotic proton translocation across the membrane.";
  const scene = { beats: [{ id: "b1", say: hard }, { id: "b2", say: "It uses ATP." }] };
  const block = { id: "e", type: "equation", lines: [{ tex: "a=b" }] };
  const everyone = codes(video([block], { level: "everyone" }, scene));
  for (const code of ["hard_words", "unexplained_term", "bare_equation"]) assert.ok(everyone.includes(code), code);
  assert.ok(!codes(video([block], { level: "expert" }, scene)).includes("hard_words"));
  assert.ok(!codes(video([block], { level: "everyone", terms: [{ term: "ATP", meaning: "the cell's fuel" }] }, scene)).includes("unexplained_term"));
  assert.ok(readingGrade("The cat sat on the mat. The dog ran to the park. We all had fun.") < 4);
  assert.equal(syllables("banana"), 3);
});

test("a term is explained once, where it is first spoken", () => {
  const spec = VideoSpec.parse(everyday);
  assert.deepEqual(termPlaces(spec).map((t) => [t.term, t.scene, t.beat]), [["yeast", "eat", "b1"], ["gluten", "how", "b2"]]);
});

test("every theme is readable", () => {
  for (const theme of THEMES) assert.deepEqual(faintColors({ theme }), [], theme);
  assert.ok(contrast("#ffffff", "#000000") > 20.9);
  assert.equal(themeOf({ theme: "night", colors: { bg: "#ffffff" } }).dark, false);
  assert.ok(codes(video([{ id: "t", type: "text", text: "hi" }], { colors: { accent: "#0c1512" } })).includes("faint_color"));
});

test("pictures are found whatever the variant", () => {
  assert.equal(pictureCode("🍞"), "1f35e");
  assert.equal(pictureCode("❤️"), "2764");
  assert.equal(pictureCode("👩🏽‍🔬"), pictureCode("👩‍🔬"));
  assert.equal(pictureCode("bread"), null);
});

test("edits apply together or not at all", () => {
  const spec = VideoSpec.parse(everyday as VideoSpecInput);
  const ops = (list: unknown[]) => list.map((o) => EditOp.parse(o));
  const next = applyEdits(spec, ops([
    { op: "say", scene: "hook", beat: "b2", say: "Who did it?" },
    { op: "set_meta", meta: { theme: "chalk", level: "student" } },
    { op: "move_scene", scene: "end", before: "hook" },
    { op: "remove_scene", scene: "how" },
  ]));
  assert.deepEqual(next.scenes.map((s) => s.id), ["end", "hook", "eat"]);
  assert.equal(next.theme, "chalk");
  assert.equal(spec.scenes.length, 4);
  // Fields an edit does not mention keep their value, even when the schema has a default.
  assert.deepEqual(next.terms, spec.terms);
  const quiet = applyEdits({ ...spec, captions: false, voice: "Puck" }, ops([{ op: "set_meta", meta: { title: "New" } }, { op: "set_scene", scene: "eat", title: "Feeding time" }]));
  assert.deepEqual([quiet.captions, quiet.voice, quiet.theme, quiet.scenes[1].layout], [false, "Puck", "playground", "wide-left"]);
  assert.throws(() => applyEdits(spec, ops([{ op: "remove_scene", scene: "how" }, { op: "remove_block", scene: "eat", block: "nope" }])), /act, say/);
  assert.throws(() => applyEdits(spec, ops([{ op: "set_meta", meta: { scenes: [] } }])));
});

test("voice drives the clock and captions stay inside their beat", () => {
  const spec = VideoSpec.parse(everyday as VideoSpecInput);
  const guess = buildTimeline(spec);
  const voiced = buildTimeline(spec, { "hook/b1": 20 });
  assert.ok(guess.estimated && voiced.duration > guess.duration);
  for (const [i, c] of voiced.captions.entries()) assert.ok(c.end > c.start && (i === 0 || c.start >= voiced.captions[i - 1].end - 1e-6));
  const chunks = captionChunks("A long sentence that goes on for quite a while, and then keeps going until it really must be split in two.", 0, 6);
  assert.ok(chunks.length === 2 && chunks[0].text.endsWith("while,"));
  assert.match(toSrt(chunks), /^1\n00:00:00,000 --> /);
});

test("a block whose parts all wait arrives with the first of them", () => {
  const beats = [{ id: "b1" }, { id: "b2" }, { id: "b3" }];
  const list = (items: object[]) => ({ type: "list", id: "l", items }) as never;
  assert.equal(arrivesOn(list([{ text: "a", at: "b3" }, { text: "b", at: "b2" }]), beats), "b2");
  assert.equal(arrivesOn(list([{ text: "a", at: "b2" }, { text: "b" }]), beats), undefined);
});

test("a drawing step may point at a part, but only at one that exists", () => {
  const drawing = (highlight: string[]) => video([{ type: "scene2d", id: "d", view: { x: [0, 10], y: [0, 6] }, objects: [{ kind: "strip", id: "dna", position: [5, 3], cells: ["A", "C", "G", "T"], size: 1 }], steps: [{ at: "b2", highlight }] }]);
  const errors = (raw: unknown) => validate(raw).issues.filter((i) => i.level === "error");
  assert.deepEqual(errors(drawing(["dna"])), []);
  assert.ok(errors(drawing(["rna"])).some((i) => i.message.includes("rna")));
});

test("a slide deck of bullet points is sent back", () => {
  const list = [{ type: "list", id: "l", items: [{ text: "one" }, { text: "two", at: "b2" }, { text: "three", at: "b3" }] }];
  const drawn = [{ type: "flow", id: "f", nodes: [{ id: "a", label: "In" }, { id: "b", label: "Out", at: "b2" }], edges: [{ from: "a", to: "b" }], steps: [{ at: "b3", highlight: ["b"] }] }];
  const scenes = (blocks: object[][]) => ({ ...(video([]) as object), scenes: blocks.map((b, i) => ({ ...(video(b) as { scenes: object[] }).scenes[0], id: `s${i}` })) });
  const flagged = (raw: unknown) => validate(raw).issues.filter((i) => i.code === "words_only").map((i) => i.scene);
  assert.deepEqual(flagged(scenes([list, drawn, list])), ["s0", "s2"]);
  assert.deepEqual(flagged(scenes([drawn, drawn, drawn, drawn, list])), []);
});

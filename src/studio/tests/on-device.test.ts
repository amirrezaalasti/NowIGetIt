/** What the public site does without a server that remembers: reading files, joining sound, passing videos on. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { strToU8, zipSync } from "fflate";
import { joined, samples } from "@/lib/learn-device";
import { PostedVideos, readLetter } from "@/lib/mcp/mailbox";
import { runWithMcpUser } from "@/lib/mcp/user-context";
import { readFile } from "@/lib/read-file";
import bread from "../examples/everyday.json";

const bytes = (s: string) => new TextEncoder().encode(s);

test("words are read out of Word, PowerPoint, web pages and text", async () => {
  const p = (...runs: string[]) => `<w:p w:rsidR="1"><w:pPr/>${runs.map((r) => `<w:r><w:t xml:space="preserve">${r}</w:t></w:r>`).join("")}</w:p>`;
  const docx = zipSync({ "word/document.xml": strToU8(`<w:document><w:body>${p("Yeast &amp; ", "sugar make gas.")}<w:p/>${p("The dough rises.")}</w:body></w:document>`), "word/styles.xml": strToU8("<w:p><w:t>no</w:t></w:p>") });
  assert.equal((await readFile("Baking notes.docx", docx)).text, "Yeast & sugar make gas.\n\nThe dough rises.");
  const slide = (t: string) => strToU8(`<p:sld><a:p><a:r><a:t>${t}</a:t></a:r></a:p></p:sld>`);
  const pptx = zipSync({ "ppt/slides/slide10.xml": slide("Tenth"), "ppt/slides/slide2.xml": slide("Second") });
  assert.equal((await readFile("deck.pptx", pptx)).text, "## Slide 2\n\nSecond\n\n## Slide 10\n\nTenth");
  const page = "<head><title>x</title></head><script>var a = '<p>no</p>'</script><h1>Bread</h1><p>It&#39;s 5&nbsp;&lt; 6 <b>warm</b> degrees.</p>";
  assert.equal((await readFile("a.html", bytes(page))).text, "Bread\n\nIt's 5 < 6 warm degrees.");
  assert.deepEqual(await readFile("My notes.txt", bytes("Something long enough to teach from.")), { title: "My notes", text: "Something long enough to teach from." });
});

test("words are read out of a PDF, and lines it broke are joined", async () => {
  const text = "BT /F1 12 Tf 72 700 Td (Yeast turns sugar into gas, and the) Tj 0 -14 Td (dough holds on to it.) Tj ET";
  const parts = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 4 0 R>>>>/Contents 5 0 R>>", "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>", `<</Length ${text.length}>>stream\n${text}\nendstream`];
  let pdf = "%PDF-1.4\n";
  const at = parts.map((body, i) => {
    const start = pdf.length;
    pdf += `${i + 1} 0 obj${body}endobj\n`;
    return start;
  });
  const xref = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  assert.equal((await readFile("paper.pdf", bytes(pdf))).text, "Yeast turns sugar into gas, and the dough holds on to it.");
});

test("a file that cannot be read says so in plain words", async () => {
  await assert.rejects(readFile("x.zip", bytes("PK")), /cannot be read here/);
  await assert.rejects(readFile("x.docx", bytes("not a zip")), /damaged or locked/);
  await assert.rejects(readFile("x.txt", bytes("  ")), /no words/);
});

test("spoken lines are joined with a short pause", async () => {
  const wav = (n: number) => {
    const head = Buffer.alloc(44);
    head.write("RIFF"); head.writeUInt32LE(36 + n * 2, 4); head.write("WAVEfmt ", 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
    head.writeUInt32LE(1000, 24); head.writeUInt32LE(2000, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write("data", 36); head.writeUInt32LE(n * 2, 40);
    return new Uint8Array(Buffer.concat([head, Buffer.alloc(n * 2, 7)]));
  };
  const whole = samples(new Uint8Array(await joined([samples(wav(1000))!, samples(wav(500))!]).arrayBuffer()))!;
  assert.deepEqual([whole.rate, whole.channels, whole.data.length / 2], [1000, 1, 1000 + 280 + 500 + 280]);
  assert.equal(samples(new Uint8Array(bytes("ID3 an mp3, not a wav, but long enough to look at"))), null);
});

const ada = { id: "ada" };
const as = <T>(id: string, work: () => Promise<T>) => runWithMcpUser({ id }, work);

test("a chat app's video waits at its link and every edit is a new version", async () => {
  const videos = new PostedVideos("https://site.test");
  const made = await as(ada.id, () => videos.create(bread));
  assert.match(made.open!, /^https:\/\/site\.test\/studio\/vid_[0-9a-f]{32}$/);
  assert.equal(made.report.claims.filter((c) => c.status === "unconfirmed").length, 1);
  const edited = await as(ada.id, () => videos.edit(made.id, [{ op: "say", scene: "hook", beat: "b1", say: "Bread puffs up." }]));
  assert.equal(edited.report.spec!.scenes[0].beats[0].say, "Bread puffs up.");
  const letter = (await readLetter(made.id))!;
  assert.equal(letter.rev, 2);
  assert.equal(letter.video.scenes[0].beats[0].say, "Bread puffs up.");
  await assert.rejects(as(ada.id, () => videos.edit(made.id, [{ op: "remove_scene", scene: "nope" }])), /no scene "nope"/);
  assert.equal((await readLetter(made.id))!.rev, 2);
  assert.deepEqual((await as(ada.id, () => videos.list())).map((v) => v.id), [made.id]);
});

test("other people's chat apps cannot read or change it, and bad documents are not kept", async () => {
  const videos = new PostedVideos("https://site.test");
  const made = await as(ada.id, () => videos.create(bread));
  await assert.rejects(as("bob", () => videos.read(made.id)), /no such video/);
  await assert.rejects(as("bob", () => videos.edit(made.id, [{ op: "remove_scene", scene: "hook" }])), /no such video/);
  assert.deepEqual(await as("bob", () => videos.list()), []);
  const bad = await as("bob", () => videos.create({ title: "x", scenes: [] }));
  assert.equal(bad.id, "");
  assert.equal(bad.open, undefined);
  assert.equal(await readLetter("../etc"), null);
});

test("quotes are checked against an attached source", async () => {
  const videos = new PostedVideos("https://site.test");
  const { id } = await as(ada.id, () => videos.create(bread));
  await as(ada.id, () => videos.revise(id, ({ video }) => ({ sources: { book: { title: "Book", text: "Warm yeast works faster than cold yeast." } }, video: { ...video, sources: [{ id: "book", title: "Book" }] } })));
  assert.match(await as(ada.id, () => videos.source(id, "book")), /Warm yeast/);
  const claim = (quote: string) => ({ op: "put_claim" as const, scene: "hook", claim: { id: "q", kind: "source" as const, text: "Warm yeast is faster.", source: "book", quote } });
  const status = async (quote: string) => (await as(ada.id, () => videos.edit(id, [claim(quote)]))).report.claims.find((c) => c.id === "q")!.status;
  assert.equal(await status("Warm yeast works faster than cold yeast."), "verified");
  assert.equal(await status("Warm yeast is ten times faster."), "failed");
});

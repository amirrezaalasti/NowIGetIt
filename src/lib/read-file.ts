/** Reads the words out of a document. Works in the browser, so files never leave the device, and on a server. */

/** The same limit as the server's reader. */
export const MOST = 80_000;
export const READABLE = ".pdf,.docx,.pptx,.html,.htm,.md,.markdown,.txt,.csv,.adoc,.asciidoc";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const plain = (s: string) =>
  s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (all, code: string) => {
    if (code[0] !== "#") return ENTITIES[code.toLowerCase()] ?? all;
    const n = /^#x/i.test(code) ? Number.parseInt(code.slice(2), 16) : Number(code.slice(1));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
  });

export function fromHtml(html: string): string {
  const words = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|noscript|svg|head)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article)\b[^>]*>/gi, "\n\n")
    .replace(/<[^>]+>/g, " ");
  return plain(words)
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n[\s]*/g, "\n\n");
}

/** Word and PowerPoint files are zipped XML; paragraphs are <w:p> or <a:p>, words <w:t> or <a:t>. */
const paragraphs = (xml: string) =>
  [...xml.matchAll(/<(w|a):p\b[^>]*?(?:\/>|>([\s\S]*?)<\/\1:p>)/g)]
    .map(([, , body]) => [...(body ?? "").matchAll(/<(?:w|a):(?:t\b[^>]*>([^<]*)<|(tab|br)\b)/g)].map(([, text, gap]) => (gap ? " " : plain(text))).join("").trim())
    .filter(Boolean);

async function fromOffice(bytes: Uint8Array, kind: "docx" | "pptx"): Promise<string> {
  const { unzipSync, strFromU8 } = await import("fflate");
  const wanted = kind === "docx" ? /^word\/document\.xml$/ : /^ppt\/slides\/slide\d+\.xml$/;
  const parts = unzipSync(bytes, { filter: (f) => wanted.test(f.name) && f.originalSize < 40_000_000 });
  const number = (name: string) => Number(/(\d+)\.xml$/.exec(name)?.[1] ?? 0);
  return Object.keys(parts)
    .sort((a, b) => number(a) - number(b))
    .map((name) => (kind === "pptx" ? `## Slide ${number(name)}\n\n` : "") + paragraphs(strFromU8(parts[name])).join("\n\n"))
    .join("\n\n");
}

/** Joins lines that a PDF broke, so a sentence can be quoted whole. */
const unbroken = (page: string) =>
  page
    .replace(/(\p{Ll})-\n(\p{Ll})/gu, "$1$2")
    .replace(/([^\n.!?:])\n(?=[^\n])/g, "$1 ")
    .replace(/[^\S\n]+/g, " ");

async function fromPdf(bytes: Uint8Array): Promise<string> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const { text } = await extractText(await getDocumentProxy(bytes), { mergePages: false });
  return text.map((page) => unbroken(page).trim()).filter(Boolean).join("\n\n");
}

export async function readFile(name: string, bytes: Uint8Array): Promise<{ title: string; text: string }> {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
  if (!READABLE.split(",").includes(`.${ext}`)) throw new Error(`${name} cannot be read here. Use a PDF, Word, PowerPoint, web page or text file.`);
  let text: string;
  try {
    if (ext === "pdf") text = await fromPdf(bytes);
    else if (ext === "docx" || ext === "pptx") text = await fromOffice(bytes, ext);
    else {
      const raw = new TextDecoder().decode(bytes);
      text = ext === "html" || ext === "htm" ? fromHtml(raw) : raw;
    }
  } catch (e) {
    throw new Error(`${name} could not be read. It may be damaged or locked with a password.`, { cause: e });
  }
  text = text.replace(/\n{3,}/g, "\n\n").trim().slice(0, MOST);
  if (text.length < 20) throw new Error(ext === "pdf" ? `${name} holds pictures of pages, not words, so it cannot be read. Try a version with text you can select.` : `There are no words in ${name}.`);
  return { title: name.replace(/\.\w+$/, "").slice(0, 200), text };
}

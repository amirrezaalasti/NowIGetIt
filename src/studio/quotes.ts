/** Finds passages worth quoting, so a claim can cite the exact words. */
const STOP = new Set("a an and are as at be but by for from has have in is it its of on or that the their this to was were which with what how why who does do".split(" "));
const terms = (text: string) => (text.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []).filter((w) => !STOP.has(w));
const stem = (w: string) => (w.length > 5 ? w.slice(0, 5) : w);

export type Passage = { quote: string; score: number };

export function findPassages(text: string, about: string, limit = 5): Passage[] {
  const wanted = [...new Set(terms(about).map(stem))];
  if (!wanted.length) return [];
  const sentences = text
    .replace(/\r/g, "")
    .split(/(?<=[.!?。！？])\s+(?=[\p{Lu}\p{N}"“(])|\n\s*\n/u)
    .map((x) => x.replace(/\s+/g, " ").trim())
    .filter((x) => x.length >= 25);
  const seen = new Map<string, number>();
  const bags = sentences.map((x) => new Set(terms(x).map(stem)));
  for (const w of wanted) seen.set(w, bags.filter((b) => b.has(w)).length);
  return sentences
    .map((quote, i) => ({
      quote: quote.slice(0, 600),
      // Rare words say more about the topic than common ones.
      score: wanted.reduce((n, w) => n + (bags[i].has(w) ? Math.log(1 + sentences.length / (1 + seen.get(w)!)) : 0), 0) / Math.sqrt(1 + quote.length / 300),
    }))
    .filter((p) => p.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

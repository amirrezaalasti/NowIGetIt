/** Checks that a video for everyone uses words everyone knows. */
import type { VideoSpec } from "./spec";

export const wordsOf = (text: string) => text.match(/\p{L}[\p{L}\p{M}'’-]*/gu) ?? [];
export const sentencesOf = (text: string) => text.split(/(?<=[.!?。！？])\s+/).filter((x) => wordsOf(x).length);

export function syllables(word: string): number {
  const w = word.toLowerCase().replace(/[^a-z]/g, "");
  if (w.length <= 3) return 1;
  const core = w.replace(/(?:[^laeiouy]es|[^dt]ed|[^laeiouy]e)$/, "").replace(/^y/, "");
  return Math.max(1, core.match(/[aeiouy]{1,2}/g)?.length ?? 1);
}

/** Flesch-Kincaid school grade. Only meaningful for English. */
export function readingGrade(text: string): number {
  const words = wordsOf(text);
  const sentences = Math.max(1, sentencesOf(text).length);
  if (words.length < 12) return 0;
  return 0.39 * (words.length / sentences) + 11.8 * (words.reduce((n, w) => n + syllables(w), 0) / words.length) - 15.59;
}

/** Long words anyone would still know, so they are not worth a warning. */
const EASY = new Set(
  "actually already another anything anybody everybody everything everyone everywhere somebody something different energy family animal animals usually important remember together yesterday tomorrow january february september october november december imagine idea ideas area areas several temperature computer computers telephone television electricity electric water bicycle vegetable vegetables banana hospital medicine exercise beautiful difficult natural material materials favourite favorite interesting carefully completely exactly probably finally original gradually immediately direction directions information conversation question questions company companies expensive history military government city cities country countries dangerous delicious continue battery batteries machine machines popular similar enormous umbrella museum library holiday holidays opposite invisible impossible possible available community society memory memories discover discovered discovery explanation example examples".split(" "),
);
const COMMON_SHORT = new Set("I A OK TV AM PM UK US USA EU UN CD DVD FAQ ID IT PC AC DC ATM GPS USB HD".split(" "));

const mentions = (text: string, term: string) => {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?:s|es)?(?![\\p{L}\\p{N}])`, "iu").test(text);
};

/** Where each hard word is first spoken; its meaning is shown there. */
export function termPlaces(spec: Pick<VideoSpec, "terms" | "scenes">): Array<{ term: string; meaning: string; scene: string; beat: string }> {
  const order = new Map(spec.scenes.flatMap((x) => x.beats.map((b) => `${x.id}/${b.id}`)).map((k, i) => [k, i]));
  const places = spec.terms.flatMap(({ term, meaning }) => {
    for (const scene of spec.scenes) for (const beat of scene.beats) if (mentions(beat.say, term)) return [{ term, meaning, scene: scene.id, beat: beat.id }];
    return [];
  });
  return places.sort((a, b) => order.get(`${a.scene}/${a.beat}`)! - order.get(`${b.scene}/${b.beat}`)!);
}

export type Advice = { code: string; message: string };

export function plainAdvice(spec: VideoSpec, index: number): Advice[] {
  const scene = spec.scenes[index];
  const spoken = scene.beats.map((b) => b.say).join(" ");
  const out: Advice[] = [];
  const explained = spec.terms.map((t) => t.term.toLowerCase());
  const known = (word: string) => explained.some((t) => t === word.toLowerCase() || t.split(/\s+/).includes(word.toLowerCase()));

  const long = sentencesOf(spoken).find((x) => wordsOf(x).length > 24);
  if (long) out.push({ code: "long_sentence", message: `"${wordsOf(long).slice(0, 6).join(" ")}…" is ${wordsOf(long).length} words; split it, listeners cannot re-read` });

  const short = [...new Set(spoken.match(/\b[A-Z][A-Z0-9]{1,5}\b/g) ?? [])].filter((a) => !COMMON_SHORT.has(a) && !known(a));
  if (short.length) out.push({ code: "unexplained_term", message: `${short.join(", ")}: say it in full or add it to terms` });

  if (spec.language.startsWith("en")) {
    const grade = readingGrade(spoken);
    if (grade > 8.5) {
      const hard = [...new Set(wordsOf(spoken).map((w) => w.toLowerCase()))]
        .filter((w) => syllables(w) >= 3 && !EASY.has(w) && !known(w))
        .sort((a, b) => syllables(b) - syllables(a))
        .slice(0, 5);
      out.push({ code: "hard_words", message: `narration reads at school grade ${Math.round(grade)}; aim for 8 or below${hard.length ? `. Replace or explain: ${hard.join(", ")}` : ""}` });
    }
  }
  const bare = scene.blocks.filter((b) => b.type === "equation" && b.lines.some((l) => !l.note));
  for (const b of bare) out.push({ code: "bare_equation", message: `${b.id}: say in plain words what each line means (note), or show it as a picture` });
  return out;
}

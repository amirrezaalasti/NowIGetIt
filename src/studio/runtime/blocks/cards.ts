/** Big picture cards: steps to follow, things to compare, parts of a whole. */
import { h, rich } from "../dom";
import { mix } from "../motion";
import { picture } from "../picture";
import type { ViewFactory } from "../view";

export const cardsView: ViewFactory<"cards"> = (block, { theme, motion, start }) => {
  const el = h("div", "cards");
  const grid = h("div", "cards-grid");
  el.append(grid);
  const waits: Promise<void>[] = [];
  const focus = motion.focus(block.steps, start);
  const cards = block.items.map((item, i) => {
    const card = h("div", "card");
    card.style.setProperty("--c", theme[item.color ?? "accent"]);
    if (item.picture) {
      const art = picture(item.picture);
      waits.push(art.ready);
      card.append(art.el);
    }
    const words = h("div", "card-words");
    const title = h("div", "card-title");
    if (block.numbered) title.append(h("span", "card-no", String(i + 1)));
    title.append(rich(item.title, theme).el);
    words.append(title);
    if (item.text) {
      const text = h("div", "card-text");
      text.append(rich(item.text, theme).el);
      words.append(text);
    }
    card.append(words);
    grid.append(card);
    return { card, from: motion.at(item.at, start), ramp: motion.ramp(motion.at(item.at, start + (item.at ? 0 : i * 0.22)), 0.55) };
  });
  let fit = 1;
  return {
    el,
    fill: true,
    ready: Promise.all(waits),
    arrivals: cards.map(({ card, from }) => ({ from, el: card })),
    resize(width, height) {
      const n = cards.length;
      const gap = 32;
      // The column count that leaves cards closest to a comfortable shape.
      const shape = (cols: number) => {
        const rows = Math.ceil(n / cols);
        const w = (width - gap * (cols - 1)) / cols;
        const hh = (height - gap * (rows - 1)) / rows;
        return { w, h: hh, empty: cols * rows - n };
      };
      const cost = (cols: number) => {
        const { w, h: hh, empty } = shape(cols);
        return Math.abs(Math.log(w / hh / (w / hh > 1.9 ? 2.6 : 0.95))) + empty * 0.35 + (w < 260 ? 2 : 0) + (hh < 150 ? 2 : 0);
      };
      const cols = Array.from({ length: n }, (_, i) => i + 1).sort((a, b) => cost(a) - cost(b))[0];
      const best = shape(cols);
      el.classList.toggle("cards-wide", best.w / best.h > 1.9);
      grid.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
      grid.style.maxHeight = `${Math.min(height, Math.ceil(n / cols) * best.w * 1.25 + gap)}px`;
      fit = 1.25;
      const over = () => grid.scrollHeight > grid.clientHeight + 2 || cards.some(({ card }) => card.scrollHeight > card.clientHeight + 2 || card.scrollWidth > card.clientWidth + 2);
      const apply = () => el.style.setProperty("--card", String(fit));
      apply();
      while (over() && fit > 0.4) {
        fit *= 0.95;
        apply();
      }
    },
    seek(t) {
      cards.forEach(({ card, from, ramp }, i) => {
        const p = ramp(t);
        card.style.opacity = String(p * mix(0.34, 1, focus(t, (step) => step.highlight.includes(i + 1), from)));
        card.style.transform = p < 1 ? `translateY(${((1 - p) * 26).toFixed(1)}px) scale(${mix(0.94, 1, p).toFixed(4)})` : "";
      });
    },
    problems: () => (fit < 0.62 ? [`card text is shrunk to ${Math.round(fit * 100)}%; use fewer cards, shorter text or a bigger region`] : []),
  };
};

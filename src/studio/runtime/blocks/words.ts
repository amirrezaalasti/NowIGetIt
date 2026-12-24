/** Blocks made of words: text, lists, equations, code, tables and big numbers. */
import { evaluate, formatNumber } from "../../expr";
import { h, reveal, rich, tex } from "../dom";
import { picture } from "../picture";
import { easeInOut, mix } from "../motion";
import type { ViewFactory } from "../view";

export const basisTag = (basis: string | undefined): HTMLElement | null =>
  basis === "illustrative" ? h("span", "basis", "Illustrative figures") : null;

export const textView: ViewFactory<"text"> = (block, { theme, motion, start }) => {
  const el = h("div", `text text-${block.style}`);
  el.style.textAlign = block.align;
  if (block.color) el.style.color = theme[block.color];
  const content = rich(block.text, theme);
  el.append(content.el);
  const params = motion.params(block.params, block.steps, start);
  const usesTime = /\{[^{}]*\bt\b[^{}]*\}/.test(block.text);
  if (usesTime) motion.continuous = true;
  return { el, fill: false, seek: (t) => void content.update({ ...params(t), t: Math.max(0, t - start) }) };
};

export const listView: ViewFactory<"list"> = (block, { theme, motion, start }) => {
  const el = h(block.ordered ? "ol" : "ul", "list");
  const waits: Promise<void>[] = [];
  const items = block.items.map((item, i) => {
    const li = h("li");
    if (item.picture) {
      const art = picture(item.picture);
      waits.push(art.ready);
      li.className = "pictured";
      li.append(art.el);
    }
    li.append(rich(item.text, theme).el);
    el.append(li);
    // Items without a beat of their own follow one another in.
    return { li, from: motion.at(item.at, start), ramp: motion.ramp(motion.at(item.at, start + (item.at ? 0 : i * 0.22)), 0.55) };
  });
  return { el, fill: false, ready: Promise.all(waits), arrivals: items.map(({ li, from }) => ({ from, el: li })), seek: (t) => items.forEach(({ li, ramp }) => reveal(li, ramp(t))) };
};

export const equationView: ViewFactory<"equation"> = (block, { theme, motion, start }) => {
  const el = h("div", "equation");
  const lines = block.lines.map((line, i) => {
    const row = h("div", "equation-line");
    row.append(tex(line.tex, theme, true));
    if (line.note) row.append(h("p", "equation-note", line.note));
    el.append(row);
    return { row, from: motion.at(line.at, start), ramp: motion.ramp(motion.at(line.at, start + (line.at ? 0 : i * 0.3)), 0.6) };
  });
  return { el, fill: false, arrivals: lines.map(({ row, from }) => ({ from, el: row })), seek: (t) => lines.forEach(({ row, ramp }) => reveal(row, ramp(t))) };
};

export const statView: ViewFactory<"stat"> = (block, { theme, motion, start }) => {
  const el = h("div", "stat");
  const value = evaluate(block.value, {});
  const number = h("div", "stat-value");
  number.style.color = theme[block.color];
  const waits: Promise<void>[] = [];
  const draw = () => {
    const art = picture(block.picture!);
    waits.push(art.ready);
    return art.el;
  };
  // "3 of 10" is easier to feel as ten things with three lit than as 30%.
  const crowd = block.of ? Array.from({ length: block.of }, () => (block.picture ? draw() : h("i", "stat-dot"))) : [];
  if (crowd.length) {
    const box = h("div", "stat-crowd");
    box.style.setProperty("--per-row", String(crowd.length <= 10 ? Math.min(crowd.length, 5) : 10));
    box.style.setProperty("--dot", theme[block.color]);
    box.append(...crowd);
    el.append(box);
  } else if (block.picture) el.append(draw());
  el.append(number, h("div", "stat-label", block.label));
  const tag = basisTag(block.basis);
  if (tag) el.append(tag);
  const ramp = motion.ramp(start, 1.3, easeInOut);
  return {
    el,
    fill: false,
    ready: Promise.all(waits),
    seek: (t) => {
      const now = value * ramp(t);
      number.textContent = `${block.prefix ?? ""}${formatNumber(now, block.digits)}${block.suffix ?? (block.of ? ` in ${block.of}` : "")}`;
      crowd.forEach((dot, i) => (dot.style.opacity = String(0.16 + 0.84 * Math.max(0, Math.min(1, now - i)))));
    },
  };
};

const KEYWORDS = new Set(
  "and as async await break case class const continue def default del do elif else enum except export extends false False final finally fn for from func function if impl import in interface is lambda let match mut new nil None not null or package pass private public pub raise return self static struct super switch this throw true True try type use var void while with yield SELECT FROM WHERE GROUP BY ORDER JOIN ON INSERT INTO VALUES".split(" "),
);
const TOKEN = /(\/\/.*|#(?![0-9a-fA-F]{3,6}\b).*|--\s.*)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)|(\b\d[\d_.]*(?:[eE][+-]?\d+)?\b)|([A-Za-z_$][\w$]*)(?=\s*(\()?)/g;

function highlight(line: string, into: HTMLElement) {
  let last = 0;
  for (const m of line.matchAll(TOKEN)) {
    into.append(line.slice(last, m.index));
    const kind = m[1] ? "comment" : m[2] ? "string" : m[3] ? "number" : KEYWORDS.has(m[4]) ? "keyword" : m[5] ? "call" : "";
    into.append(kind ? h("span", `tok-${kind}`, m[0]) : m[0]);
    last = m.index + m[0].length;
  }
  into.append(line.slice(last));
}

export const codeView: ViewFactory<"code"> = (block, { motion, start }) => {
  const el = h("div", "code");
  el.dir = "ltr";
  const rows = block.code.replace(/\t/g, "  ").split("\n").map((line, i) => {
    const row = h("div", "code-line");
    row.append(h("span", "code-no", String(i + 1)));
    const body = h("span", "code-body");
    highlight(line, body);
    row.append(body);
    el.append(row);
    return row;
  });
  const focus = motion.focus(block.steps, start);
  const lit = motion.focus(block.steps?.length ? [{ at: block.steps[0].at }] : [], start);
  return {
    el,
    fill: false,
    seek: (t) =>
      rows.forEach((row, i) => {
        const on = focus(t, (step) => i + 1 >= step.lines[0] && i + 1 <= step.lines[1]);
        row.style.opacity = String(mix(0.32, 1, on));
        // The highlight bar only exists once a step has started.
        const started = block.steps?.length ? 1 - lit(t, () => false) : 0;
        row.style.setProperty("--lit", String(on * started));
      }),
  };
};

export const tableView: ViewFactory<"table"> = (block, { theme, motion, start }) => {
  const el = h("div", "table");
  const table = h("table");
  const head = h("tr");
  block.columns.forEach((c) => head.append(h("th", "", c)));
  table.append(head);
  const rows = block.rows.map((cells, i) => {
    const tr = h("tr");
    cells.forEach((cell) => {
      const td = h("td", typeof cell === "number" ? "num" : "");
      td.append(typeof cell === "number" ? formatNumber(cell) : rich(cell, theme).el);
      tr.append(td);
    });
    table.append(tr);
    return { tr, ramp: motion.ramp(start + 0.15 + i * 0.12, 0.5) };
  });
  el.append(table);
  const tag = basisTag(block.basis);
  if (tag) el.append(tag);
  const focus = motion.focus(block.steps, start);
  return {
    el,
    fill: false,
    seek: (t) =>
      rows.forEach(({ tr, ramp }, i) => {
        tr.style.opacity = String(ramp(t) * mix(0.35, 1, focus(t, (step) => step.row === i + 1)));
      }),
  };
};

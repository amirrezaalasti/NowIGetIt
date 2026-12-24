import katex from "katex";
import { fillTemplate, templateSlots, type Vars } from "../expr";
import { texMacros, type Palette } from "../tex";

export function h(tag: string, className = "", text?: string): HTMLElement {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

const SVG = "http://www.w3.org/2000/svg";
export function s<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG, tag);
  set(el, attrs);
  return el;
}
export function set(el: Element, attrs: Record<string, string | number>) {
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
}

export function tex(source: string, palette: Palette, display = false): HTMLElement {
  const el = h("span", display ? "tex tex-display" : "tex");
  katex.render(source, el, { displayMode: display, throwOnError: false, strict: false, macros: texMacros(palette) });
  return el;
}

/**
 * Text with **bold**, *em*, `code`, $tex$ and {expr} slots. Built from DOM
 * nodes, never innerHTML, because the text comes from a model or a stranger.
 */
export function rich(text: string, palette: Palette): { el: HTMLElement; update: (vars: Vars) => boolean } {
  const el = h("span", "rich");
  const live: Array<{ node: Text; src: string }> = [];
  const plain = (parent: HTMLElement, src: string) => {
    if (!src) return;
    const node = document.createTextNode(src);
    if (templateSlots(src).length) live.push({ node, src });
    parent.append(node);
  };
  const pattern = /\$([^$]+)\$|\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*|`([^`]+)`/g;
  let last = 0;
  for (const m of text.matchAll(pattern)) {
    plain(el, text.slice(last, m.index));
    if (m[1] !== undefined) el.append(tex(m[1], palette));
    else {
      const child = h(m[2] !== undefined ? "strong" : m[3] !== undefined ? "em" : "code");
      plain(child, m[2] ?? m[3] ?? m[4]);
      el.append(child);
    }
    last = m.index + m[0].length;
  }
  plain(el, text.slice(last));
  return {
    el,
    update(vars) {
      let changed = false;
      for (const { node, src } of live) {
        const value = fillTemplate(src, vars);
        if (node.data !== value) {
          node.data = value;
          changed = true;
        }
      }
      return changed;
    },
  };
}

export function reveal(el: HTMLElement | SVGElement, p: number, rise = 18) {
  el.style.opacity = String(p);
  el.style.transform = p < 1 ? `translateY(${((1 - p) * rise).toFixed(2)}px)` : "";
}

export type Rect = { x: number; y: number; w: number; h: number };
export function union(boxes: Rect[]): Rect {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}
export const overlap = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

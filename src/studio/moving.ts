/** Whether anything in a list of drawn objects depends on t, so it never rests. */
const inExpr = /\bt\b/;
const inSlot = /\{[^{}]*\bt\b[^{}]*\}/;
const WORDS = new Set(["id", "kind", "color", "fill", "at", "until", "picture", "shade", "cells", "direction"]);

export function usesTime(objects: ReadonlyArray<object>): boolean {
  const look = (value: unknown, words: boolean): boolean =>
    typeof value === "string" ? (words ? inSlot : inExpr).test(value) : Array.isArray(value) ? value.some((v) => look(v, words)) : false;
  return objects.some((o) => Object.entries(o).some(([k, v]) => !WORDS.has(k) && look(v, k === "label" || k === "text")));
}

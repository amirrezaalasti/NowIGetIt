/** Colour macros shared by the checker and the renderer, so both accept the same TeX. */
import { COLORS, type ColorName } from "./spec";

export type Palette = Record<ColorName, string>;

export function texMacros(palette: Palette): Record<string, string> {
  // "##" is a literal "#": in a macro body, "#3" would mean the third argument.
  return Object.fromEntries(COLORS.map((name) => [`\\${name}`, `\\textcolor{${palette[name].replace("#", "##")}}{#1}`]));
}

export const TEX_MACROS = texMacros(Object.fromEntries(COLORS.map((n) => [n, "#888888"])) as Palette);

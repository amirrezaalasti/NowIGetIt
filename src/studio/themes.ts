/**
 * Looks for different tastes. A theme changes type, shape, line and texture as
 * well as colour, but never layout, so any video can switch theme safely.
 */
import { COLORS, type VideoSpec } from "./spec";
import type { Palette } from "./tex";

type Look = Palette & {
  bg: string;
  /** Centre of the background; same as bg for a flat look. */
  glow: string;
  font: string;
  display: string;
  displayWeight: number;
  /** Multiplies title size, because typefaces differ in width. */
  titleSize: number;
  radius: number;
  /** Outline of boxes in px. */
  edge: number;
  /** Share of the box colour mixed into its fill, in percent. */
  tint: number;
  shadow: string;
  pattern: "none" | "grid" | "dots" | "grain";
  /** Line quality of drawings. */
  stroke: "clean" | "rough" | "glow";
  /** Evens out how large small-looking typefaces appear. */
  adjust: string;
};
export type Theme = Look & { line: string; panel: string; dark: boolean };
export type ThemeInfo = { label: string; mood: string };

const SANS = `"Source Sans 3 Variable"`;
const FRAUNCES = `"Fraunces Variable"`;

const LOOKS: Record<VideoSpec["theme"], ThemeInfo & { look: Look }> = {
  night: {
    label: "Night",
    mood: "dark, calm, cinematic",
    look: {
      bg: "#0c1412", glow: "#16261f", ink: "#e8f0ec", muted: "#9bb0a6",
      accent: "#3ecf8e", hot: "#f0c75e", sky: "#6cb8f0", coral: "#f28b74", violet: "#b79cf2",
      font: SANS, display: FRAUNCES, displayWeight: 600, titleSize: 1,
      radius: 18, edge: 3, tint: 13, shadow: "none", pattern: "none", stroke: "clean", adjust: "none",
    },
  },
  paper: {
    label: "Paper",
    mood: "light, editorial, good for print-like topics",
    look: {
      bg: "#f4f7f4", glow: "#ffffff", ink: "#0f1c18", muted: "#566b61",
      accent: "#13805a", hot: "#a86a00", sky: "#1b6fb5", coral: "#c0452b", violet: "#6d4bc0",
      font: SANS, display: FRAUNCES, displayWeight: 600, titleSize: 1,
      radius: 18, edge: 3, tint: 13, shadow: "none", pattern: "none", stroke: "clean", adjust: "none",
    },
  },
  blueprint: {
    label: "Blueprint",
    mood: "technical drawing on a blue grid; engineering, systems",
    look: {
      bg: "#0f2a52", glow: "#143463", ink: "#eef5ff", muted: "#a9c1e3",
      accent: "#7fe3d8", hot: "#ffd166", sky: "#9cc9ff", coral: "#ffa38f", violet: "#cdbbff",
      font: `"Space Grotesk Variable"`, display: `"Space Grotesk Variable"`, displayWeight: 600, titleSize: 0.92,
      radius: 3, edge: 2.5, tint: 8, shadow: "none", pattern: "grid", stroke: "clean", adjust: "none",
    },
  },
  chalk: {
    label: "Chalkboard",
    mood: "hand-drawn on a school board; lessons, worked examples",
    look: {
      bg: "#25352f", glow: "#2f443c", ink: "#f4f1e6", muted: "#b9c6bd",
      accent: "#f6de7a", hot: "#ffb37a", sky: "#a5d8ee", coral: "#f7a6a0", violet: "#d5bdf0",
      font: `"Patrick Hand"`, display: `"Caveat Variable"`, displayWeight: 700, titleSize: 1.3,
      radius: 22, edge: 4, tint: 7, shadow: "none", pattern: "grain", stroke: "rough", adjust: "0.5",
    },
  },
  playground: {
    label: "Playground",
    mood: "bright, rounded, chunky; children and everyday topics",
    look: {
      bg: "#fff4d9", glow: "#fffaf0", ink: "#2a2150", muted: "#6b6288",
      accent: "#c2410c", hot: "#c2255c", sky: "#1267b8", coral: "#d02f2f", violet: "#6b3fd4",
      font: `"Nunito Variable"`, display: `"Fredoka Variable"`, displayWeight: 600, titleSize: 1.04,
      radius: 34, edge: 6, tint: 18, shadow: "0 10px 0 color-mix(in srgb, var(--c, var(--ink)) 28%, transparent)", pattern: "dots", stroke: "clean", adjust: "none",
    },
  },
  storybook: {
    label: "Storybook",
    mood: "warm cream paper and old-style type; history, stories, nature",
    look: {
      bg: "#f3e6cf", glow: "#faf1e0", ink: "#38271c", muted: "#735c4a",
      accent: "#9c3f22", hot: "#865a00", sky: "#275f7d", coral: "#a83246", violet: "#6a4585",
      font: `"Newsreader Variable"`, display: `"Newsreader Variable"`, displayWeight: 560, titleSize: 1.1,
      radius: 14, edge: 2.5, tint: 12, shadow: "none", pattern: "grain", stroke: "rough", adjust: "0.48",
    },
  },
  swiss: {
    label: "Swiss",
    mood: "white, bold and spare with one strong red; business, news",
    look: {
      bg: "#ffffff", glow: "#ffffff", ink: "#111111", muted: "#5f6368",
      accent: "#d4121f", hot: "#8a5a00", sky: "#0b57b7", coral: "#b0307a", violet: "#5b35ab",
      font: `"Inter Tight Variable"`, display: `"Inter Tight Variable"`, displayWeight: 760, titleSize: 0.98,
      radius: 0, edge: 3, tint: 6, shadow: "none", pattern: "none", stroke: "clean", adjust: "none",
    },
  },
  arcade: {
    label: "Arcade",
    mood: "neon on near-black; games, tech, energetic shorts",
    look: {
      bg: "#0b0716", glow: "#1b1035", ink: "#f5f0ff", muted: "#ab9fcb",
      accent: "#2ff3c8", hot: "#ffe14d", sky: "#58c8ff", coral: "#ff6b9a", violet: "#bd93ff",
      font: `"Space Grotesk Variable"`, display: `"Space Grotesk Variable"`, displayWeight: 700, titleSize: 0.95,
      radius: 10, edge: 3, tint: 14, shadow: "0 0 34px color-mix(in srgb, var(--c, var(--accent)) 38%, transparent)", pattern: "dots", stroke: "glow", adjust: "none",
    },
  },
  clear: {
    label: "High contrast",
    mood: "black background, colour-blind-safe colours, very legible type; accessibility",
    look: {
      bg: "#000000", glow: "#000000", ink: "#ffffff", muted: "#cfcfcf",
      accent: "#56c4f5", hot: "#ffd23f", sky: "#9fd3ff", coral: "#ff8c4b", violet: "#f0a3d0",
      font: `"Atkinson Hyperlegible Next Variable"`, display: `"Atkinson Hyperlegible Next Variable"`, displayWeight: 700, titleSize: 0.98,
      radius: 12, edge: 5, tint: 0, shadow: "none", pattern: "none", stroke: "clean", adjust: "0.54",
    },
  },
};

export const THEME_INFO = Object.fromEntries(
  Object.entries(LOOKS).map(([k, { label, mood, look }]) => [k, { label, mood, colors: { bg: look.bg, ink: look.ink, accent: look.accent, hot: look.hot, sky: look.sky } }]),
) as Record<VideoSpec["theme"], ThemeInfo & { colors: Record<"bg" | "ink" | "accent" | "hot" | "sky", string> }>;

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const fade = (hex: string, alpha: number) => `rgba(${rgb(hex).join(",")},${alpha})`;
const luminance = (hex: string) => {
  const [r, g, b] = rgb(hex).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** WCAG contrast ratio, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The theme with the video's own brand colours applied. */
export function themeOf(spec: Pick<VideoSpec, "theme" | "colors">): Theme {
  const base = LOOKS[spec.theme].look;
  const own = spec.colors ?? {};
  const look: Look = { ...base, ...own, glow: own.bg ?? base.glow };
  const dark = luminance(look.bg) < 0.2;
  return { ...look, dark, line: fade(look.ink, dark ? 0.18 : 0.2), panel: fade(look.ink, dark ? 0.06 : 0.05) };
}

/** Colours too close to the background to read. */
export function faintColors(spec: Pick<VideoSpec, "theme" | "colors">): Array<{ color: string; ratio: number }> {
  const theme = themeOf(spec);
  return COLORS.map((color) => ({ color, ratio: contrast(theme[color], theme.bg) })).filter((c) => c.ratio < (c.color === "ink" ? 7 : 4));
}

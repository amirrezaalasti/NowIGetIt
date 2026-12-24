import type { Block, BlockOf, BlockType } from "../spec";
import type { Motion } from "./motion";
import type { Theme } from "./theme";

export type ViewContext = {
  theme: Theme;
  motion: Motion;
  /** Scene seconds when the block enters. */
  start: number;
  assets: Record<string, string>;
  /** Beat starts in scene seconds, for custom code. */
  beats: Record<string, number>;
};

export type View = {
  el: HTMLElement;
  /** Fill views stretch to the space left over; content views take what they need. */
  fill: boolean;
  resize?(width: number, height: number): void;
  seek(t: number): void | Promise<void>;
  dispose?(): void;
  /** Problems only visible once the block has a size. */
  problems?(): string[];
  /** Why the block cannot be drawn at all. A file with a hole in it is never made. */
  broken?(): string | false;
  ready?: Promise<unknown>;
  /** Parts that arrive on beats of their own, so the scene can stay balanced. */
  arrivals?: Array<{ from: number; el: HTMLElement }>;
};

export type ViewFactory<T extends BlockType> = (block: BlockOf<T>, ctx: ViewContext) => View;
export type AnyFactory = (block: Block, ctx: ViewContext) => View;

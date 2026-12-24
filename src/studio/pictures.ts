/**
 * About 1,600 ready-made colour drawings (Fluent Emoji, MIT), chosen by emoji.
 * Models know emoji well and the checker knows every one that exists, so a
 * picture is never made up and costs one token instead of a drawing.
 */
import { PICTURE_CODES } from "./picture-codes";

const KNOWN = new Set(PICTURE_CODES.split(" "));

/** File name (without .svg) of the drawing for an emoji, or null. */
export function pictureCode(emoji: string): string | null {
  const code = [...emoji.trim()]
    .map((c) => c.codePointAt(0)!)
    // Presentation marks and skin tones do not change which drawing it is.
    .filter((c) => c !== 0xfe0f && c !== 0xfe0e && !(c >= 0x1f3fb && c <= 0x1f3ff))
    .map((c) => c.toString(16).padStart(4, "0"))
    .join("-");
  return KNOWN.has(code) ? code : null;
}

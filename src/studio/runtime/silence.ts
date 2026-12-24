/**
 * The add-on AAC encoder, used where a browser has none of its own (Firefox, Chrome on
 * Linux), never answers again when sound follows perfect silence, as it does in every
 * video. So its input is lifted off zero by an amount far too small to hear (-100 dB).
 */
export function liftOffZero(samples: Float32Array): void {
  for (let i = 0; i < samples.length; i += 1) samples[i] += 1e-5;
}

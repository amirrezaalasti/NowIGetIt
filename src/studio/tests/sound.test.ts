/** The add-on sound encoder, as Firefox uses it when a video is exported. */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { registerAacEncoder } from "@mediabunny/aac-encoder";
import { AudioSample, AudioSampleSource, BufferTarget, Mp4OutputFormat, Output, Quality } from "mediabunny";
import { liftOffZero } from "../runtime/silence";

// The encoder's worker never ends by itself.
after(() => void setTimeout(() => process.exit(), 300));

test("sound that follows silence is encoded instead of freezing the encoder", { timeout: 15_000 }, async () => {
  const rate = 48_000;
  const track = new Float32Array(rate * 3);
  // Silence, a voice-like sound with overtones, silence, and the sound again. A plain tone does not show the fault.
  const voice = (i: number) => [1, 2, 3, 4, 5, 6, 7, 8].reduce((sum, k) => sum + (0.1 / k) * Math.sin(i * 0.0157 * k), 0);
  for (const from of [0.3, 1.9]) for (let i = 0; i < rate * 0.8; i += 1) track[from * rate + i] = voice(i);
  liftOffZero(track);
  assert.ok(track[0] > 0 && track[0] < 0.0001);
  registerAacEncoder();
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat(), target });
  const source = new AudioSampleSource({ codec: "aac", quality: new Quality("high") });
  output.addAudioTrack(source);
  await output.start();
  const sample = new AudioSample({ data: track, format: "f32", numberOfChannels: 1, sampleRate: rate, timestamp: 0 });
  await source.add(sample);
  sample.close();
  source.close();
  await output.finalize();
  assert.ok(target.buffer!.byteLength > 10_000);
});

// Ported from Hex (https://github.com/anomalyco/hex), src/transcription/
// pause_segmenter.rs, gguf_session.rs and engine/pause_chunks.rs.
// Copyright (c) 2026 Christopher Langton, MIT License.

/** The rate every model here hears audio at. */
export const SAMPLE_RATE = 16_000;
/** 20 ms, the stretch each level is taken over. */
export const FRAME_SAMPLES = SAMPLE_RATE / 50;

/** How far above the noise floor a frame may sit and still count as quiet. */
const QUIET_MARGIN_DB = 4;
/**
 * Below this a frame is quiet whatever the floor. A quiet built-in microphone
 * can carry a whole dictation under -55.
 */
const QUIET_MINIMUM_DB = -70;
const LOWEST_FLOOR_DB = -90;
/** How far above the noise floor a frame has to sit to be a voice, and its lowest level. */
const SPEECH_MARGIN_DB = 12;
const SPEECH_MINIMUM_DB = -55;
/** About 3 dB a second at 50 frames a second. */
const FLOOR_RISE_DB_PER_FRAME = 0.06;

/** Quiet kept before the first sound, so the opening word is whole. */
const LEAD_IN_SAMPLES = 1_600;
/** Quiet kept after the last sound. */
const TAIL_SAMPLES = 1_280;

/** A frame's level in dBFS, with any constant offset on the signal removed. */
function levelDb(frame: Float32Array): number {
  let sum = 0;
  for (const sample of frame) {
    sum += sample;
  }
  const mean = sum / frame.length;
  let energy = 0;
  for (const sample of frame) {
    energy += (sample - mean) ** 2;
  }
  energy /= frame.length;
  return Number.isFinite(energy) ? 10 * Math.log10(Math.max(energy, 1e-18)) : 0;
}

function isQuietAt(level: number, floor: number): boolean {
  return (
    level <=
    Math.max(
      Math.max(floor, LOWEST_FLOOR_DB) + QUIET_MARGIN_DB,
      QUIET_MINIMUM_DB,
    )
  );
}

/**
 * Tells pauses from everything else, a frame at a time, against a noise floor
 * that falls at once and rises slowly, so the gaps between words can't drag
 * it up to the voice. Speech a few dB over a steady hum is neither quiet nor
 * speech, so what is cut as a pause is never a soft word.
 */
export class FrameLevels {
  #floorDb: number | undefined;

  read(frame: Float32Array): { isQuiet: boolean; isSpeech: boolean } {
    const level = levelDb(frame);
    const floor =
      this.#floorDb !== undefined && level >= this.#floorDb
        ? this.#floorDb + FLOOR_RISE_DB_PER_FRAME
        : Math.max(level, LOWEST_FLOOR_DB);
    this.#floorDb = floor;
    return {
      isQuiet: isQuietAt(level, floor),
      isSpeech: level > Math.max(floor + SPEECH_MARGIN_DB, SPEECH_MINIMUM_DB),
    };
  }
}

/** Splits audio that arrives in any lengths into whole frames. */
export class FrameReader {
  #frame = new Float32Array(FRAME_SAMPLES);
  #filled = 0;

  read(samples: Float32Array): Float32Array[] {
    const frames: Float32Array[] = [];
    for (let at = 0; at < samples.length;) {
      const taken = samples.subarray(at, at + FRAME_SAMPLES - this.#filled);
      this.#frame.set(taken, this.#filled);
      this.#filled += taken.length;
      at += taken.length;
      if (this.#filled === FRAME_SAMPLES) {
        frames.push(this.#frame);
        this.#frame = new Float32Array(FRAME_SAMPLES);
        this.#filled = 0;
      }
    }
    return frames;
  }
}

export function joinSamples(parts: readonly Float32Array[]): Float32Array {
  const all = new Float32Array(
    parts.reduce((length, part) => length + part.length, 0),
  );
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

/** The whole frames of `samples`, in order; a part of one at the end is left out. */
function framesOf(samples: Float32Array): Float32Array[] {
  const frames: Float32Array[] = [];
  for (let at = 0; at + FRAME_SAMPLES <= samples.length; at += FRAME_SAMPLES) {
    frames.push(samples.subarray(at, at + FRAME_SAMPLES));
  }
  return frames;
}

/**
 * `samples` without the long quiet at either end, which leads the model to
 * leave out punctuation, and where what is left starts. Audio that is quiet
 * throughout comes back whole.
 */
export function trimSilence(samples: Float32Array): {
  samples: Float32Array;
  start: number;
} {
  const levels = framesOf(samples).map((frame) => levelDb(frame));
  const floor = levels.reduce((low, level) => Math.min(low, level), Infinity);
  const isSound = (level: number) => !isQuietAt(level, floor);
  const first = levels.findIndex(isSound);
  const last = levels.findLastIndex(isSound);
  if (first === -1) {
    return { samples, start: 0 };
  }
  const start = Math.max(0, first * FRAME_SAMPLES - LEAD_IN_SAMPLES);
  const end = Math.min(
    samples.length,
    (last + 1) * FRAME_SAMPLES + TAIL_SAMPLES,
  );
  return start < end
    ? { samples: samples.subarray(start, end), start }
    : { samples, start: 0 };
}

/** The quiet stretch a forced cut looks for. */
const QUIET_SPAN_SAMPLES = SAMPLE_RATE / 10;

/** The middle of the quietest 100 ms of `samples`, the latest on a tie. */
export function quietestPoint(samples: Float32Array): number {
  const span = Math.min(QUIET_SPAN_SAMPLES, samples.length);
  let energy = 0;
  for (const sample of samples.subarray(0, span)) {
    energy += sample ** 2;
  }
  let lowest = energy;
  let start = 0;
  for (let at = span; at < samples.length; at += 1) {
    energy += (samples[at] ?? 0) ** 2 - (samples[at - span] ?? 0) ** 2;
    if (energy <= lowest) {
      lowest = energy;
      start = at - span + 1;
    }
  }
  return start + Math.floor(span / 2);
}

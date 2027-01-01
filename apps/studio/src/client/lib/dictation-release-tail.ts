// Ported from Hex (https://github.com/anomalyco/hex), src/dictation/
// release_tail.rs. Copyright (c) 2026 Christopher Langton, MIT License.

import {
  FRAME_SAMPLES,
  FrameLevels,
  FrameReader,
  SAMPLE_RATE,
} from "@/dictation-engine/speech-level";

const framesIn = (ms: number) => (ms * SAMPLE_RATE) / 1000 / FRAME_SAMPLES;

/** Quiet this long, counting from before Stop, means the last word was over. */
const QUIET_FRAMES = framesIn(200);
/** Always heard after Stop, however quiet it was. */
const LEAST_FRAMES = framesIn(40);
/** Heard after Stop when it was not quiet. */
const USUAL_FRAMES = framesIn(200);
/** Heard at most, for someone who goes on talking. */
const MOST_FRAMES = framesIn(600);
/** A gap between words, or longer than one: past it nobody is talking. */
const SPEECH_GAP_FRAMES = framesIn(160);

/**
 * How much to go on recording after Stop. People press it while the last word
 * is still being said, and a recording that ends there loses that word.
 */
export class ReleaseTail {
  readonly #levels = new FrameLevels();
  #quiet = 0;
  readonly #reader = new FrameReader();
  #sinceSpeech = Number.POSITIVE_INFINITY;
  /** Frames heard since Stop, once it was pressed. */
  #tail: number | undefined;

  /** Stop was pressed. */
  begin(): void {
    this.#tail = 0;
  }

  hear(samples: Float32Array): void {
    for (const frame of this.#reader.read(samples)) {
      const { isQuiet, isSpeech } = this.#levels.read(frame);
      this.#quiet = isQuiet ? this.#quiet + 1 : 0;
      this.#sinceSpeech = isSpeech ? 0 : this.#sinceSpeech + 1;
      if (this.#tail !== undefined) {
        this.#tail += 1;
      }
    }
  }

  /** Whether enough has been heard since Stop. */
  get isOver(): boolean {
    const tail = this.#tail ?? 0;
    return (
      tail >= MOST_FRAMES ||
      (tail >= LEAST_FRAMES && this.#quiet >= QUIET_FRAMES) ||
      (tail >= USUAL_FRAMES && this.#sinceSpeech >= SPEECH_GAP_FRAMES)
    );
  }
}

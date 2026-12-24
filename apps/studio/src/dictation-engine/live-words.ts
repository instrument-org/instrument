// Ported from Hex (https://github.com/anomalyco/hex), src/transcription/
// engine/streaming.rs. Copyright (c) 2026 Christopher Langton, MIT License.

import {
  FRAME_SAMPLES,
  FrameLevels,
  FrameReader,
  joinSamples,
} from "./speech-level.ts";

/** The model reading audio as it arrives. */
export type SpeechStream = {
  close: () => void;
  feed: (samples: Float32Array) => Promise<void>;
  words: () => { interim: string; settled: string };
};

/**
 * How much of a pause the stream hears before the rest is cut: longer than a
 * chunk and its lookahead, so the words before the pause are read during it.
 */
const PAUSE_HEAD_SAMPLES = 40_000;
/** How much of a cut pause is kept just before speech starts again. */
const PAUSE_TAIL_FRAMES = 4_800 / FRAME_SAMPLES;

/**
 * The words read while the person is talking. The stream hears only the start
 * and end of a long pause, since it drops the first word after one longer
 * than it remembers.
 */
export class LiveWords {
  readonly #frames = new FrameReader();
  #pauseSamples = 0;
  readonly #levels = new FrameLevels();
  readonly #stream: SpeechStream;
  #tail: Float32Array[] = [];

  constructor(stream: SpeechStream) {
    this.#stream = stream;
  }

  close(): void {
    this.#stream.close();
  }

  words(): { interim: string; settled: string } {
    return this.#stream.words();
  }

  async feed(samples: Float32Array): Promise<void> {
    const heard = this.#frames
      .read(samples)
      .flatMap((frame) => this.#withoutLongPause(frame));
    if (heard.length > 0) {
      await this.#stream.feed(joinSamples(heard));
    }
  }

  /** What the stream should hear once `frame` has been said. */
  #withoutLongPause(frame: Float32Array): Float32Array[] {
    if (!this.#levels.read(frame).isQuiet) {
      this.#pauseSamples = 0;
      const held = this.#tail;
      this.#tail = [];
      return [...held, frame];
    }
    this.#pauseSamples += FRAME_SAMPLES;
    if (this.#pauseSamples <= PAUSE_HEAD_SAMPLES) {
      return [frame];
    }
    this.#tail.push(frame);
    if (this.#tail.length > PAUSE_TAIL_FRAMES) {
      this.#tail.shift();
    }
    return [];
  }
}

import { joinReadings, type Word } from "./join-pieces.ts";
import { LiveWords, type SpeechStream } from "./live-words.ts";
import {
  joinSamples,
  quietestPoint,
  SAMPLE_RATE,
  trimSilence,
} from "./speech-level.ts";

/** The speech model, as a take uses it. It can't read while a stream is open. */
export type SpeechModel = {
  openStream: () => Promise<SpeechStream>;
  /** Reads a finished stretch of audio, which is the more accurate way. */
  read: (samples: Float32Array) => Promise<Word[]>;
  /** How much of a stretch is somebody talking, in samples. */
  speechIn: (samples: Float32Array) => Promise<number>;
};

/**
 * How long a piece runs. Longer is more for Stop to wait for, and shorter is
 * more of the recording read twice.
 */
const PIECE_SAMPLES = 10 * SAMPLE_RATE;
/** Where the end of a piece is searched for a quiet point to cut at. */
const CUT_SEARCH_SAMPLES = 5 * SAMPLE_RATE;
/** What a piece hears of its neighbors: words read without what is around them come out wrong. */
const CONTEXT_SAMPLES = 3 * SAMPLE_RATE;
/** This long with speech in it and no word begun means the model skipped what was said, which it now and then does for whole sentences. */
const SKIPPED_SAMPLES = 3 * SAMPLE_RATE;
/** Times a stretch is cut down and read again before its words are given up on. */
const READ_AGAIN = 2;
/** What a skipped stretch hears on either side of it. */
const SKIPPED_CONTEXT_SAMPLES = SAMPLE_RATE;
/**
 * How much of such a stretch has to be speech. A cough or a dog read again on
 * its own, without the words around it, comes out as a "yeah" nobody said.
 */
const SKIPPED_SPEECH_SAMPLES = SAMPLE_RATE;
/** Quiet after the last word, which the model needs to write the closing mark. */
const CLOSING_SILENCE = new Float32Array(0.4 * SAMPLE_RATE);

/**
 * One recording being turned into words. Its live words, when on, are read as
 * the audio arrives, to be shown and then replaced: reading a stretch whole
 * is more accurate, and a chunked read mostly loses the last period. So the
 * audio is also read in overlapping pieces while the person goes on talking,
 * and Stop waits for the last piece alone, however long the recording. Each
 * piece takes the place of its live words, which start over where it ends.
 */
export class Take {
  #audio = new Float32Array(60 * SAMPLE_RATE);
  #live: LiveWords | undefined;
  readonly #model: SpeechModel;
  /** Where the pieces read so far end. */
  #readTo = 0;
  #read: Word[] = [];

  /** Samples heard so far. */
  length = 0;

  private constructor(model: SpeechModel, live: LiveWords | undefined) {
    this.#model = model;
    this.#live = live;
  }

  static async start(
    model: SpeechModel,
    { live }: { live: boolean },
  ): Promise<Take> {
    return new Take(
      model,
      live ? new LiveWords(await model.openStream()) : undefined,
    );
  }

  /** The audio from `start` to `end`, not to be kept: it changes as more is heard. */
  audio(start = 0, end = this.length): Float32Array {
    return this.#audio.subarray(start, end);
  }

  get isLive(): boolean {
    return this.#live !== undefined;
  }

  /** The words heard live so far, or nothing where live words are off. */
  words(): { interim: string; settled: string } | undefined {
    const live = this.#live?.words();
    return (
      live && {
        interim: live.interim,
        settled: [
          ...this.#read
            .filter((word) => word.start < this.#readTo)
            .map((word) => word.text),
          ...(live.settled ? [live.settled] : []),
        ].join(" "),
      }
    );
  }

  /** Turns live words off for the rest of the take. */
  stopLiveWords(): void {
    this.#live?.close();
    this.#live = undefined;
  }

  async hear(samples: Float32Array): Promise<void> {
    this.#keep(samples);
    await this.#live?.feed(samples);
  }

  /** Whether a whole piece, and what it hears past its end, has been said. */
  get hasPieceToRead(): boolean {
    return this.length - this.#readTo >= PIECE_SAMPLES + CONTEXT_SAMPLES;
  }

  async readPiece(): Promise<void> {
    const wasLive = this.isLive;
    this.stopLiveWords();
    const searchFrom = this.#readTo + PIECE_SAMPLES - CUT_SEARCH_SAMPLES;
    await this.#readUpTo(
      searchFrom +
        quietestPoint(this.audio(searchFrom, searchFrom + CUT_SEARCH_SAMPLES)),
    );
    if (wasLive) {
      this.#live = new LiveWords(await this.#model.openStream());
      await this.#live.feed(this.audio(this.#readTo));
    }
  }

  /** Stop: reads what is left and gives every word. */
  async finish(): Promise<string> {
    this.stopLiveWords();
    while (this.hasPieceToRead) {
      await this.readPiece();
    }
    if (this.#readTo < this.length) {
      await this.#readUpTo(this.length);
    }
    return this.#read.map((word) => word.text).join(" ");
  }

  #keep(samples: Float32Array): void {
    if (this.length + samples.length > this.#audio.length) {
      const larger = new Float32Array(
        Math.max(this.#audio.length * 2, this.length + samples.length),
      );
      larger.set(this.#audio.subarray(0, this.length));
      this.#audio = larger;
    }
    this.#audio.set(samples, this.length);
    this.length += samples.length;
  }

  async #readUpTo(end: number): Promise<void> {
    const cut = this.#readTo;
    const words = await this.#wordsBetween(
      Math.max(0, cut - CONTEXT_SAMPLES),
      Math.min(this.length, end + CONTEXT_SAMPLES),
    );
    this.#read = joinReadings(this.#read, words, cut);
    this.#readTo = end;
  }

  /** The words between `from` and `to`, with any stretch the model skipped read again on its own. */
  async #wordsBetween(
    from: number,
    to: number,
    readAgain = READ_AGAIN,
  ): Promise<Word[]> {
    let words = await this.#readBetween(from, to);
    if (readAgain === 0) {
      return words;
    }
    const starts = [from, ...words.map((word) => word.start), to];
    for (const [index, start] of starts.entries()) {
      const end = starts[index + 1] ?? start;
      if (
        end - start <= SKIPPED_SAMPLES ||
        (await this.#model.speechIn(this.audio(start, end))) <=
          SKIPPED_SPEECH_SAMPLES
      ) {
        continue;
      }
      // The same audio would be skipped again, so most of it is halved.
      const middle = Math.floor((start + end) / 2);
      const stretches =
        end - start > (to - from) / 2
          ? [
              { end: middle, start },
              { end, start: middle },
            ]
          : [{ end, start }];
      const after = words.filter((word) => word.start >= end);
      words = words.filter((word) => word.start <= start);
      for (const stretch of stretches) {
        words = joinReadings(
          words,
          await this.#wordsBetween(
            Math.max(from, stretch.start - SKIPPED_CONTEXT_SAMPLES),
            Math.min(to, stretch.end + SKIPPED_CONTEXT_SAMPLES),
            readAgain - 1,
          ),
          // The word a stretch follows is kept as it was first read.
          Math.max(stretch.start, (words.at(-1)?.start ?? -1) + 1),
        );
      }
      words = joinReadings(words, after, end);
    }
    return words;
  }

  async #readBetween(from: number, to: number): Promise<Word[]> {
    const audio = this.audio(from, to);
    // The model hears a word in a cough or a bark.
    if ((await this.#model.speechIn(audio)) === 0) {
      return [];
    }
    const { samples, start } = trimSilence(audio);
    const words = await this.#model.read(
      joinSamples([samples, CLOSING_SILENCE]),
    );
    return words.map((word) => ({
      ...word,
      start: from + start + word.start,
    }));
  }
}

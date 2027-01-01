import { joinReadings, joinText, type Word } from "./join-pieces.ts";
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
  /**
   * Reads a finished stretch of audio, which is the more accurate way. A
   * model that doesn't time its words gives all of them as one.
   */
  read: (
    samples: Float32Array,
    language: string | undefined,
  ) => Promise<Word[]>;
  /** The parts of a stretch where somebody is talking, in samples. */
  speechIn: (samples: Float32Array) => Promise<Stretch[]>;
  /** Whether it says when each word began, by which overlapping pieces are joined. */
  timesWords: boolean;
};

type Stretch = { end: number; start: number };

/** How a recording is cut into pieces, in samples. */
type Pieces = {
  /** What a piece hears of its neighbors: words read without what is around them come out wrong. */
  context: number;
  /** Where the end of a piece is searched for a quiet point to cut at. */
  cutSearch: number;
  /** How long a piece runs. Longer is more for Stop to wait for, and shorter is more of the recording read twice. */
  length: number;
};

const OVERLAPPING: Pieces = {
  context: 3 * SAMPLE_RATE,
  cutSearch: 5 * SAMPLE_RATE,
  length: 10 * SAMPLE_RATE,
};
/**
 * With no times to join by, pieces only meet. They run longer, so fewer cuts
 * fall in a sentence, and the cut has longer to find a pause. Whisper hears
 * 30 seconds at most and takes as long over less.
 */
const MEETING: Pieces = {
  context: 0,
  cutSearch: 12 * SAMPLE_RATE,
  length: 24 * SAMPLE_RATE,
};
/** What is kept around the speech for a model that fills a silence with words nobody said. */
const SPEECH_MARGIN_SAMPLES = 0.5 * SAMPLE_RATE;
/** A silence this long, once enough has been said, ends a reading: Whisper drops a whole sentence before or after one. */
const SENTENCE_PAUSE_SAMPLES = SAMPLE_RATE;
const SENTENCE_SAMPLES = 5 * SAMPLE_RATE;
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
/** How far from where a reading would begin a pause to begin at is searched for. */
const START_SEARCH_SAMPLES = 1.5 * SAMPLE_RATE;
/**
 * Quiet before the first word. A reading that opens in the middle of a word
 * can come back with nothing at all.
 */
const OPENING_SILENCE = new Float32Array(0.3 * SAMPLE_RATE);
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
  readonly #language: string | undefined;
  #live: LiveWords | undefined;
  readonly #onRead: () => void;
  readonly #signal: AbortSignal | undefined;
  readonly #model: SpeechModel;
  readonly #pieces: Pieces;
  /** Where the pieces read so far end. */
  #readTo = 0;
  #read: Word[] = [];

  /** Samples heard so far. */
  length = 0;

  private constructor(
    model: SpeechModel,
    language: string | undefined,
    live: LiveWords | undefined,
    onRead: () => void,
    signal: AbortSignal | undefined,
  ) {
    this.#model = model;
    this.#language = language;
    this.#onRead = onRead;
    this.#signal = signal;
    this.#live = live;
    this.#pieces = model.timesWords ? OVERLAPPING : MEETING;
  }

  static async start(
    model: SpeechModel,
    {
      language,
      live,
      onRead = () => undefined,
      signal,
    }: {
      language?: string;
      live: boolean;
      /** Told after every reading, of which a long recording takes many. */
      onRead?: () => void;
      /** Gives the take up before the next reading. */
      signal?: AbortSignal;
    },
  ): Promise<Take> {
    return new Take(
      model,
      language,
      live ? new LiveWords(await model.openStream()) : undefined,
      onRead,
      signal,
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
    return (
      this.length - this.#readTo >= this.#pieces.length + this.#pieces.context
    );
  }

  async readPiece(): Promise<void> {
    const wasLive = this.isLive;
    this.stopLiveWords();
    const { cutSearch, length } = this.#pieces;
    const searchFrom = this.#readTo + length - cutSearch;
    await this.#readUpTo(
      searchFrom +
        quietestPoint(this.audio(searchFrom, searchFrom + cutSearch)),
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
    return joinText(this.#read);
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

  /** The quietest point around `at` and no later than `latest`, to begin a reading at. */
  #pauseNear(at: number, latest: number): number {
    const from = Math.max(0, Math.round(at) - START_SEARCH_SAMPLES);
    return at <= 0
      ? 0
      : from +
          quietestPoint(
            this.audio(
              from,
              Math.min(latest, Math.round(at) + START_SEARCH_SAMPLES),
            ),
          );
  }

  async #readUpTo(end: number): Promise<void> {
    const cut = this.#readTo;
    const { context } = this.#pieces;
    const words = await this.#wordsBetween(
      context === 0 ? cut : this.#pauseNear(cut - context, cut),
      Math.min(this.length, end + context),
      // Without times there is no telling what was skipped.
      this.#model.timesWords ? READ_AGAIN : 0,
    );
    this.#read = joinReadings(this.#read, words, cut);
    this.#readTo = end;
  }

  /** The words between `from` and `to`, with any stretch the model skipped read again on its own. */
  async #wordsBetween(
    from: number,
    to: number,
    readAgain: number,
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
        lengthOf(await this.#model.speechIn(this.audio(start, end))) <=
          SKIPPED_SPEECH_SAMPLES
      ) {
        continue;
      }
      // The same audio would be skipped again, so most of it is halved.
      const middle = this.#pauseNear((start + end) / 2, end);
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
            Math.max(
              from,
              this.#pauseNear(
                stretch.start - SKIPPED_CONTEXT_SAMPLES,
                stretch.start,
              ),
            ),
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
    const speech = await this.#model.speechIn(audio);
    if (lengthOf(speech) === 0) {
      return [];
    }
    const readings: Word[] = [];
    for (const { samples, start } of this.#model.timesWords
      ? [trimSilence(audio)]
      : sentencesIn(audio, speech)) {
      this.#signal?.throwIfAborted();
      const words = await this.#model.read(
        joinSamples([OPENING_SILENCE, samples, CLOSING_SILENCE]),
        this.#language,
      );
      this.#onRead();
      readings.push(
        ...words.map((word) => ({
          ...word,
          start: Math.max(
            from,
            from + start + word.start - OPENING_SILENCE.length,
          ),
        })),
      );
    }
    return readings;
  }
}

function lengthOf(stretches: readonly Stretch[]): number {
  return stretches.reduce((total, { end, start }) => total + end - start, 0);
}

/** The speech in `audio` with a little around it and without the long pauses, and where each part starts. */
function sentencesIn(
  audio: Float32Array,
  speech: readonly Stretch[],
): { samples: Float32Array; start: number }[] {
  const parts: Stretch[] = [];
  for (const { end, start } of speech) {
    const last = parts.at(-1);
    if (
      last &&
      (start - last.end < SENTENCE_PAUSE_SAMPLES ||
        last.end - last.start < SENTENCE_SAMPLES)
    ) {
      last.end = end;
    } else {
      parts.push({ end, start });
    }
  }
  return parts.map((part) => {
    const start = Math.max(0, part.start - SPEECH_MARGIN_SAMPLES);
    return {
      samples: audio.subarray(start, part.end + SPEECH_MARGIN_SAMPLES),
      start,
    };
  });
}

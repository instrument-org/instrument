import { type SpeechPiece } from "@instrument-org/shared/speech";
import { sum } from "radashi";

/** How long one character takes to say, until some of the reading is made. */
const USUAL_SECONDS_PER_CHARACTER = 0.065;

/**
 * How long each piece of a reading lasts: the ones made so far exactly, and
 * the rest guessed from their words at the pace of the ones made.
 */
export class ReadingLengths {
  #lengths: readonly number[];
  readonly #made = new Map<number, number>();
  readonly #pieces: readonly SpeechPiece[];

  constructor(pieces: readonly SpeechPiece[]) {
    this.#pieces = pieces;
    this.#lengths = this.#measured();
  }

  get total() {
    return sum(this.#lengths);
  }

  /** The piece at a place in the reading, and how far into it that is. */
  at(position: number) {
    let left = position;
    for (const [piece, length] of this.#lengths.entries()) {
      if (left < length || piece === this.#lengths.length - 1) {
        return { offset: Math.min(left, length), piece };
      }
      left -= length;
    }
    return { offset: 0, piece: 0 };
  }

  /** The seconds ahead of a piece. */
  before(piece: number) {
    return sum(this.#lengths.slice(0, piece));
  }

  clear() {
    this.#made.clear();
    this.#lengths = this.#measured();
  }

  isAllMadeFrom(piece: number) {
    return this.isMadeBetween(piece, this.#pieces.length);
  }

  /** Whether every piece from `from` up to `to`, itself left out, is made. */
  isMadeBetween(from: number, to: number) {
    return this.#pieces
      .slice(from, to)
      .every((_, at) => this.#made.has(from + at));
  }

  made(piece: number, seconds: number) {
    this.#made.set(piece, seconds);
    this.#lengths = this.#measured();
  }

  #measured() {
    let seconds = 0;
    let characters = 0;
    for (const [at, { pause, text }] of this.#pieces.entries()) {
      const length = this.#made.get(at);
      if (length !== undefined) {
        seconds += length - pause;
        characters += text.length;
      }
    }
    const each =
      characters === 0 ? USUAL_SECONDS_PER_CHARACTER : seconds / characters;
    return this.#pieces.map(
      ({ pause, text }, at) => this.#made.get(at) ?? pause + text.length * each,
    );
  }
}

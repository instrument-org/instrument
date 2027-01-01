import {
  type SpeechPiece,
  speechPieces,
  speechVoice,
  type SpeechVoiceId,
} from "@instrument-org/shared/speech";

import {
  unknownSpeaker,
  unknownVoice,
} from "../../model-text/commands/speak-command";

/** How a stretch of text is said. */
export interface Delivery {
  pace: number;
  seed: number;
  temperature: number;
  voice: SpeechVoiceId;
}

export interface Passage extends SpeechPiece {
  how: Delivery;
}

export class SpeakUsageError extends Error {}

/** The most seconds `[pause n]` adds. */
const LONGEST_PAUSE = 60;

export function voiceNamed(name: string): SpeechVoiceId {
  const voice = speechVoice(name);
  if (!voice) {
    throw new SpeakUsageError(unknownVoice(name));
  }
  return voice.id;
}

export function numberBetween(
  what: string,
  given: string,
  [least, most]: readonly [number, number],
  { isWhole = false } = {},
): number {
  const value = given.trim() === "" ? NaN : Number(given);
  if (
    !(value >= least && value <= most) ||
    (isWhole && !Number.isInteger(value))
  ) {
    throw new SpeakUsageError(
      `${what} takes a ${isWhole ? "whole number" : "number"} from ${least} to ${most}, not ${given}`,
    );
  }
  return value;
}

export const PACE_RANGE = [-0.5, 0.5] as const;
export const SEED_RANGE = [0, 2 ** 32 - 1] as const;
export const VARIATION_RANGE = [0, 1] as const;

/** `pace 0.2, seed 4` as what it changes. */
function changesIn(text: string): Partial<Delivery> {
  const changes: Partial<Delivery> = {};
  for (const part of text.split(",")) {
    const [name = "", value = ""] = part.trim().split(/\s*[\s=:]\s*/, 2);
    switch (name.toLowerCase()) {
      case "pace": {
        changes.pace = numberBetween("pace", value, PACE_RANGE);
        break;
      }
      case "seed": {
        changes.seed = numberBetween("seed", value, SEED_RANGE, {
          isWhole: true,
        });
        break;
      }
      case "variation": {
        changes.temperature = numberBetween(
          "variation",
          value,
          VARIATION_RANGE,
        );
        break;
      }
      default: {
        throw new SpeakUsageError(
          `(${text}): takes pace, seed and variation, as (pace 0.2, seed 4)`,
        );
      }
    }
  }
  return changes;
}

const PAUSE = /^\[pause\s+([\d.]+)\s*s?\]$/i;
/** `Name:` or `Name (pace 0.2):`, of one or two words. */
const SPEAKER =
  /^(\p{L}[\p{L}\p{N}.'’_-]*(?: [\p{L}\p{N}][\p{L}\p{N}.'’_-]*)?)(?:\s*\(([^)]*)\))?:(?:\s+|$)/u;

/** Text as the passages it is said in, each paragraph a blank line apart. */
export function passagesOfText(text: string, how: Delivery): Passage[] {
  const passages: Passage[] = [];
  for (const paragraph of text.split(/\r?\n[^\S\n]*\r?\n/)) {
    addWords(passages, paragraph.replaceAll(/\s+/g, " ").trim(), how);
  }
  return passages;
}

/**
 * A script as the passages it is said in: a line each, by whoever its name
 * says, or by the last one named. `cast` has the voices of names that are
 * not a voice's own.
 */
export function passagesOfScript(
  script: string,
  how: Delivery,
  cast: ReadonlyMap<string, SpeechVoiceId>,
): Passage[] {
  const passages: Passage[] = [];
  let { voice } = how;
  for (const [index, written] of script.split(/\r?\n/).entries()) {
    const line = written.trim();
    const speaker = SPEAKER.exec(line);
    const [opening = "", name = "", changes] = speaker ?? [];
    if (speaker) {
      const named = cast.get(name.toLowerCase()) ?? speechVoice(name)?.id;
      if (!named) {
        throw new SpeakUsageError(unknownSpeaker(index + 1, name));
      }
      voice = named;
    }
    addWords(passages, line.slice(opening.length).trim(), {
      ...how,
      ...(changes === undefined ? {} : changesIn(changes)),
      voice,
    });
  }
  return passages;
}

function addWords(passages: Passage[], words: string, how: Delivery) {
  const pause = PAUSE.exec(words)?.[1];
  if (pause !== undefined) {
    const seconds = numberBetween("[pause]", pause, [0, LONGEST_PAUSE]);
    const before = passages.at(-1);
    if (before) {
      before.pause += seconds;
    } else {
      passages.push({ how, pause: seconds, text: "" });
    }
    return;
  }
  if (/[\p{L}\p{N}]/u.test(words)) {
    passages.push(...speechPieces(words).map((piece) => ({ ...piece, how })));
  }
}

/** Whether most of the text's letters are of another alphabet than English's. */
export function isInAnotherAlphabet(text: string): boolean {
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  const latin = text.match(/\p{Script=Latin}/gu)?.length ?? 0;
  return letters > 0 && latin < letters / 2;
}

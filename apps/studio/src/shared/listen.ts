import {
  SPEECH_SPEEDS,
  SPEECH_VOICE_IDS,
  type SpeechPiece,
} from "@instrument-org/shared/speech";
import { APP_PROTOCOL } from "@instrument-org/shared";
import { z } from "zod";

/** The host a reading's sound is served from (`electron-main/lib/listen.ts`). */
export const READING_HOST = "reading";

/**
 * The silence each source opens with, in seconds, which a player skips.
 * Chromium reads this much of a sound before it will play any, so the words
 * start as soon as the first are made.
 */
export const LEAD_SECONDS = 3;

/** The sound of a reading from one of its pieces to its end. */
export function readingUrl(id: string, piece: number) {
  return `${APP_PROTOCOL}://${READING_HOST}/${id}/${piece}.wav`;
}

export const SpeechVoiceIdSchema = z.enum(SPEECH_VOICE_IDS);
export const SpeechSpeedSchema = z.literal(SPEECH_SPEEDS);

export const SpeechPieceSchema = z.object({
  pause: z.number(),
  text: z.string(),
}) satisfies z.ZodType<SpeechPiece>;

/**
 * A reply read aloud, or a voice trying out a line in Settings. There is one
 * of each at most, and a sample pauses the reply.
 */
export const ReadingKindSchema = z.enum(["reply", "sample"]);
export type ReadingKind = z.output<typeof ReadingKindSchema>;

/** How far the voice's download is, as `downloadLine` words it. */
export interface VoiceDownload {
  progress: { total: number; transferred: number };
  /** Bytes a second, once it is known. */
  speed?: number;
  /** Nothing has arrived for a while. */
  waiting: boolean;
}

/**
 * What a reading tells the window that asked for it, which it lasts as long
 * as: `downloading` while this computer gets the voice, which it does once,
 * `begun` when its sound can be asked for, `made` each time another piece's
 * length is known, and `interrupted` when something else starts to play.
 * `notDownloaded` when the voice could not be had, `failed` when its speech
 * could not be made, and `replaced` when another reading takes its place
 * each end it.
 */
export type ReadingEvent =
  | { download: VoiceDownload; type: "downloading" }
  | { id: string; type: "begun" }
  | {
      /** The room it takes that the disk doesn't have, where that is why. */
      needsMb: number | undefined;
      type: "notDownloaded";
    }
  | { piece: number; seconds: number; type: "made" }
  | { type: "failed" }
  | { type: "interrupted" }
  | { type: "replaced" };

import { base } from "@/electron-main/rpc/base";
import { getMachinePreferences } from "@/electron-main/stores/machine/preferences";
import {
  ReadingKindSchema,
  SpeechPieceSchema,
  SpeechSpeedSchema,
  SpeechVoiceIdSchema,
} from "@/shared/listen";
import { z } from "zod";

/**
 * Reads a reply aloud for as long as the caller listens, so a window that
 * goes away ends its reading. The sound itself is played from `readingUrl`.
 */
const read = base
  .input(
    z.object({
      /** The piece it starts at. */
      from: z.number().int().nonnegative(),
      kind: ReadingKindSchema,
      pieces: z.array(SpeechPieceSchema).min(1),
      voice: SpeechVoiceIdSchema,
    }),
  )
  .handler(async function* ({ input, signal }) {
    const { readAloud } = await import("@/electron-main/lib/listen");
    yield* readAloud({ ...input, signal });
  });

/** Picks the voice replies are read in. */
const setVoice = base
  .input(z.object({ voice: SpeechVoiceIdSchema }))
  .handler(({ input }) => {
    getMachinePreferences().set("listenVoice", input.voice);
  });

/** Picks how fast replies are read. */
const setSpeed = base
  .input(z.object({ speed: SpeechSpeedSchema }))
  .handler(({ input }) => {
    getMachinePreferences().set("listenSpeed", input.speed);
  });

export const listen = { read, setSpeed, setVoice };

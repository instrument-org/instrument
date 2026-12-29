import { z } from "zod";

import { defineTool, type MacAppDefinition } from "./tool";

const DEFAULT_LIMIT = 50;

const RecordingSchema = z.object({
  date: z.string().nullable(),
  duration: z.number().nullable(),
  folder: z.string().nullable(),
  id: z.number(),
  onThisMac: z.boolean(),
  title: z.string().nullable(),
  transcript: z.boolean().nullable(),
});

const Id = z.int().positive();

export const VOICE_MEMOS_APP: MacAppDefinition = {
  about:
    "Voice Memos on this Mac: finds the person's recordings, reads the transcripts Voice Memos made of them, and copies recordings into a folder. It can't record, rename or delete. A recording with no transcript can still be read: copy it with export_recordings, then transcribe the copy with the local-ml skill.",
  bundleId: "com.apple.VoiceMemos",
  name: "Voice Memos",
  server: "apple-voice-memos",
  through: "script",
  tools: [
    defineTool({
      description:
        "Recordings, newest first, without those in Recently Deleted: each its id, title, date, length in seconds, folder, whether its audio is on this Mac (onThisMac false is only in iCloud), and whether Voice Memos made a transcript (null where the file isn't here to tell). words looks in titles and in everything said; passage is the part of the transcript that matched, with its time.",
      input: {
        folder: z.string().min(1).optional().meta({
          description: "Only this Voice Memos folder's, by its name.",
        }),
        from: z.string().min(1).optional().meta({
          description:
            "Only from this date on, as 2026-10-06 or 2026-10-06T14:30.",
        }),
        has_transcript: z.boolean().optional().meta({
          description: "Only those with a transcript, or with false without.",
        }),
        limit: z
          .int()
          .positive()
          .optional()
          .meta({
            description: `At most this many, ${DEFAULT_LIMIT} by default.`,
          }),
        to: z
          .string()
          .min(1)
          .optional()
          .meta({ description: "The last day, included." }),
        words: z.string().min(1).optional().meta({
          description:
            "Only those whose title and transcript together have every one of these words.",
        }),
      },
      limited: { default: DEFAULT_LIMIT, list: "recordings" },
      name: "find_recordings",
      output: {
        recordings: z.array(
          RecordingSchema.extend({ passage: z.string().nullable() }),
        ),
      },
      reachesApp: false,
      readOnly: true,
      run: async (input, { backend }, take) => {
        const { found, unheard } = await backend.voiceMemos.findRecordings(
          backend.voiceMemosRecordings,
          input,
          take,
        );
        return {
          ...(input.words !== undefined &&
            unheard > 0 && {
              missed: `${unheard} more had no transcript to look in, so only ${unheard === 1 ? "its title was" : "their titles were"} searched. has_transcript false lists the ones without.`,
            }),
          structured: { recordings: found },
        };
      },
    }),
    defineTool({
      description:
        "What was said in one recording, from the transcript Voice Memos made: a line per passage, each starting with its time as [m:ss]. It doesn't say who is speaking.",
      input: {
        id: Id.meta({
          description: "The recording's id, as find_recordings printed it.",
        }),
      },
      name: "read_transcript",
      output: {
        language: z.string().nullable(),
        passages: z.array(
          z.object({ start: z.number().nullable(), text: z.string() }),
        ),
        recording: RecordingSchema,
      },
      reachesApp: false,
      readOnly: true,
      run: async ({ id }, { backend }) => {
        const { timedLine } = backend.voiceMemos;
        const { recording, transcript } =
          await backend.voiceMemos.readTranscript(
            backend.voiceMemosRecordings,
            id,
          );
        const { language, passages } = transcript;
        const about = [
          recording.title ?? `Recording ${id}`,
          recording.date,
          language,
        ].filter((each) => each !== null);
        return {
          structured: { language, passages, recording },
          text: `${about.join(" · ")}\n\n${
            passages.length === 0
              ? "Voice Memos heard no speech in it."
              : passages.map(timedLine).join("\n")
          }`,
        };
      },
    }),
    defineTool({
      description:
        "Copy recordings' audio files into a folder of yours, by the ids find_recordings printed, to transcribe, convert or share. Each copy is named for its title and is an .m4a or .qta file, which ffmpeg reads. Nothing in Voice Memos changes.",
      folders: ["to"],
      input: {
        ids: z.array(Id).min(1).meta({
          description: "The recordings' ids, as find_recordings printed them.",
        }),
        to: z.string().min(1).meta({
          description:
            "The folder the copies go in, which has to exist. A name already there gets a number added.",
        }),
      },
      name: "export_recordings",
      output: {
        copied: z.array(z.object({ id: z.number(), path: z.string() })),
      },
      reachesApp: false,
      readOnly: true,
      run: async ({ ids, to }, { backend }) => {
        const copied = await backend.voiceMemos.exportRecordings(
          backend.voiceMemosRecordings,
          ids,
          to,
        );
        return {
          structured: { copied },
          text: copied.map((each) => each.path).join("\n"),
        };
      },
    }),
  ],
};

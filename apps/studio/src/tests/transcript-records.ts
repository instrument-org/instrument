import { type TranscriptRecords } from "@/client/components/transcript/transcript-data";

/**
 * Records for a transcript under test, with nothing in them but what is
 * given: no tasks, videos or commands, and every path where it was named.
 */
export function transcriptRecords(
  given: Partial<TranscriptRecords> = {},
): TranscriptRecords {
  return {
    commands: [],
    hostPathOf: (path) => path,
    parts: [],
    projects: [],
    taskMessages: new Map(),
    tasks: [],
    videos: [],
    ...given,
  };
}

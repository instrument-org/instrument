/** What a report says beside the error: counts, never a word of a chat. */
type ReplayProblemData = Record<string, number | string>;

let reporter: ((error: Error, data: ReplayProblemData) => void) | undefined;
const reported = new Set<string>();

/**
 * Says where a Claude Code that does not read the history written for it is
 * reported. It is the app's to know of and nothing a person can act on: the
 * chat goes on with its history as text.
 */
export function setClaudeReplayProblemReporter(
  report: (error: Error, data: ReplayProblemData) => void,
) {
  reporter = report;
}

/**
 * Reports a problem the first time this process meets it: a release that
 * reads transcripts another way does so at every replay.
 */
export function reportReplayProblem(
  message: string,
  data: ReplayProblemData,
  cause?: unknown,
) {
  console.warn(`[claude-account] ${message}`, data, cause ?? "");
  if (reported.has(message)) {
    return;
  }
  reported.add(message);
  reporter?.(new Error(message, { cause }), data);
}

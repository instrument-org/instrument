/** A Claude Code that does not read the history written for it. */
export interface ClaudeReplayProblem {
  /** What a report says beside the error: counts, never a word of a chat. */
  data: Record<string, number | string>;
  error: Error;
  /**
   * Whether the model answered without some of the history. Otherwise it got
   * all of it, as text.
   */
  leftOut: boolean;
  /** The session it was met in, when the request named one. */
  sessionId: string | undefined;
}

let reporter: ((problem: ClaudeReplayProblem) => void) | undefined;
const reported = new Set<string>();

/** Says where a Claude Code that does not read history is reported. */
export function setClaudeReplayProblemReporter(
  report: (problem: ClaudeReplayProblem) => void,
) {
  reporter = report;
}

/**
 * Reports a problem the first time this process meets it: a release that
 * reads transcripts another way does so at every replay.
 */
export function reportReplayProblem(
  message: string,
  {
    cause,
    data,
    leftOut,
    sessionId,
  }: Omit<ClaudeReplayProblem, "error"> & { cause?: unknown },
) {
  console.warn(`[claude-account] ${message}`, data, cause ?? "");
  if (reported.has(message)) {
    return;
  }
  reported.add(message);
  reporter?.({
    data,
    error: new Error(message, { cause }),
    leftOut,
    sessionId,
  });
}

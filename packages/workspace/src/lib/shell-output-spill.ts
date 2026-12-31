import { type BashExecResult } from "just-bash";

import { keptStderr } from "./shell-commands/command-runs";
import { type TruncateMiddleResult, truncateMiddle } from "./truncate-buffer";

/**
 * Output over which the shell writes a command's output to its spill file
 * itself and sends its client only the head and tail the agent is shown
 * (`spillLargeOutput`). A command's output can reach the shell's ceiling
 * (`SANDBOX_MAX_BYTES`), and its client is the workspace's host, whose heap
 * every open chat shares. Under it the client reads the output whole, as
 * the browser's snapshot folding and the scans for refusals and app guides
 * need.
 */
const SHELL_SPILL_OVER_BYTES = 1024 * 1024;

/**
 * The counts of a command's whole output, which the shell wrote to the spill
 * file, where what came back is only its head and tail.
 */
export type SpilledOutput = Pick<
  TruncateMiddleResult,
  | "keptHeadBytes"
  | "keptTailBytes"
  | "omittedLines"
  | "totalBytes"
  | "totalLines"
>;

/** A shell command's result, with `spilled` where its output was written to the spill file. */
export type ShellExecResult = BashExecResult & { spilled?: SpilledOutput };

/** A command's output as the agent reads it: stdout, then stderr. */
export function joinedOutput({
  stderr,
  stdout,
}: Pick<BashExecResult, "stderr" | "stdout">): string {
  return [stdout, stderr].filter(Boolean).join("\n");
}

/**
 * Where a command's output is over `overBytes`, writes it whole through
 * `write` and gives the result with stdout its head and tail
 * (`truncateMiddle`), stderr and `joinedStderr` only what a record keeps
 * (`keptStderr`), and the counts of the whole as `spilled`. One under it, or one `write` fails on, comes back
 * as it was.
 */
export async function spillLargeOutput(
  result: BashExecResult,
  write: (output: string) => Promise<void>,
  { overBytes = SHELL_SPILL_OVER_BYTES }: { overBytes?: number } = {},
): Promise<ShellExecResult> {
  if (
    Buffer.byteLength(result.stdout) + Buffer.byteLength(result.stderr) <=
    overBytes
  ) {
    return result;
  }
  const output = joinedOutput(result);
  try {
    await write(output);
  } catch {
    return result;
  }
  const {
    content,
    keptHeadBytes,
    keptTailBytes,
    omittedLines,
    totalBytes,
    totalLines,
  } = truncateMiddle(output);
  return {
    ...result,
    ...(result.joinedStderr !== undefined && {
      joinedStderr: keptStderr(result.joinedStderr),
    }),
    spilled: {
      keptHeadBytes,
      keptTailBytes,
      omittedLines,
      totalBytes,
      totalLines,
    },
    stderr: keptStderr(result.stderr),
    stdout: content,
  };
}

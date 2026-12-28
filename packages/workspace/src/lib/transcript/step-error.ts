import { z } from "zod";

import {
  CUT_OFF_TOOL_CALL_ERROR_TEXT,
  isInterruptedByClosing,
  STOPPED_TOOL_CALL_ERROR_TEXT,
  SUPERSEDED_TOOL_CALL_ERROR_TEXT,
} from "../../constants";
import { type SessionMessagePart } from "../../schemas/session/message-part";
import { getToolNameByType } from "../get-tool-name-by-type";

/** What went wrong in a call, short enough to travel with its row. */
export interface StepError {
  /** What it was asked to do: its command, or the file or page it named. */
  asked?: string;
  /** The last of what it said about the failure. */
  said?: string;
  title: string;
}

/** The most of a command or an error a step carries; the records have the rest. */
const ERROR_CHARS = 300;

/** Errors that say someone, or the end of the reply, stopped the call. */
const STOPPED_TEXTS = new Set([
  CUT_OFF_TOOL_CALL_ERROR_TEXT,
  STOPPED_TOOL_CALL_ERROR_TEXT,
  SUPERSEDED_TOOL_CALL_ERROR_TEXT,
  // The same sentence as older builds stored it.
  "This action was interrupted by a newer message from the user, and may not have finished.",
]);

/** Programs that exit 1 to say there was no match, or that two things differ. */
const ANSWERS_WITH_1 = new Set([
  "[",
  "cmp",
  "diff",
  "egrep",
  "fgrep",
  "grep",
  "pgrep",
  "rg",
  "test",
  "which",
]);

const AskedSchema = z
  .object({ command: z.string(), filePath: z.string(), url: z.string() })
  .partial();

/** What is read of a shell call's `CommandRunSchema` rows, whose module loads only under Node. */
const RunSchema = z.looseObject({
  exitCode: z.number().optional(),
  failed: z.number().optional(),
  name: z.string(),
  stderr: z.string().optional(),
});

/** The fields a tool's answer says a failure in, whichever tool it was. */
const SaidSchema = z.looseObject({
  errorMessage: z.string().optional().catch(undefined),
  exitCode: z.number().optional().catch(undefined),
  message: z.string().optional().catch(undefined),
  output: z.string().optional().catch(undefined),
  ran: z.array(RunSchema).optional().catch(undefined),
  stderr: z.string().optional().catch(undefined),
});

/**
 * What went wrong in a finished call, or nothing for one that worked, that
 * someone stopped, or whose refusal the row itself gives a reason for
 * (`blocked`). A command that failed where the call as a whole came back fine,
 * behind a pipe or in a loop, is an error too.
 */
export function stepErrorOf(
  part: SessionMessagePart.ToolPart,
  { blocked, failed }: { blocked: boolean; failed: boolean },
): StepError | undefined {
  if (blocked) {
    return undefined;
  }
  const input = AskedSchema.safeParse(part.input);
  const { command, filePath, url } = input.success ? input.data : {};
  const asked = (command ?? filePath ?? url)?.trim().slice(0, ERROR_CHARS);
  const tool = getToolNameByType(part.type);
  const error = (title: string, said: string | undefined): StepError => {
    const last = said?.trim().slice(-ERROR_CHARS);
    return { ...(asked && { asked }), ...(last && { said: last }), title };
  };

  if (part.state === "output-error") {
    return STOPPED_TEXTS.has(part.errorText) ||
      isInterruptedByClosing(part.errorText)
      ? undefined
      : error(`${tool} failed`, part.errorText);
  }
  if (part.state !== "output-available" || part.preliminary === true) {
    return undefined;
  }
  const parsed = SaidSchema.safeParse(part.output);
  const output = parsed.success ? parsed.data : {};
  if (failed) {
    return output.exitCode === undefined
      ? error(`${tool} failed`, output.errorMessage ?? output.message)
      : error(
          `Command failed (exit ${output.exitCode})`,
          output.stderr ?? output.output,
        );
  }
  const run = output.ran?.find(
    (each) =>
      (each.failed ?? 0) > 0 &&
      !(each.exitCode === 1 && !each.stderr && ANSWERS_WITH_1.has(each.name)),
  );
  return (
    run &&
    error(
      run.exitCode === undefined
        ? `${run.name} failed`
        : `${run.name} failed (exit ${run.exitCode})`,
      run.stderr,
    )
  );
}

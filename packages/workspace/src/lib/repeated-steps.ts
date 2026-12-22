import ms from "ms";
import { isEqual, omit } from "radashi";

import { type SessionMessage } from "../schemas/session/message";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { isToolPart } from "./is-tool-part";

/** Steps the same in a row before the agent is told so. */
export const REPEATED_STEPS_TOLD = 3;

/** Steps the same in a row that end the turn. */
export const REPEATED_STEPS_MAX = 5;

/** A step whose calls ran this long was waiting on something, and may well ask again. */
const WAITED_MS = ms("10 seconds");

/** What a call says about itself, or a result about its run, which varies while the work repeats. */
const VARYING_INPUT = ["activity", "explanation"];
const VARYING_OUTPUT = ["durationMs", "modifiedAt"];

/**
 * How many of the turn's latest steps in a row made the same calls and got
 * the same results, counting back to the message the turn began with: 1 for
 * a step unlike the one before it, 0 when the latest made no call or waited.
 * A step is compared whole, so calls made side by side are one step's.
 */
export function repeatedSteps(
  messages: readonly SessionMessage.WithParts[],
): number {
  const start = messages.findLastIndex((message) => message.role === "user");
  const steps = messages
    .slice(start + 1)
    .filter(
      (message) =>
        message.role === "assistant" && message.metadata.error === undefined,
    )
    .map((message) => message.parts.filter(isToolPart));
  const last = steps.at(-1);
  if (last === undefined || last.length === 0) {
    return 0;
  }
  const different = steps.findLastIndex(
    (step) =>
      step.length !== last.length ||
      step.some((call, index) => {
        const other = last[index];
        return other === undefined || waited(call) || !isSameCall(call, other);
      }),
  );
  return steps.length - 1 - different;
}

function waited({ metadata }: SessionMessagePart.ToolPart): boolean {
  return (
    "endedAt" in metadata &&
    metadata.endedAt instanceof Date &&
    metadata.startedAt !== undefined &&
    metadata.endedAt.getTime() - metadata.startedAt.getTime() >= WAITED_MS
  );
}

function isSameCall(
  one: SessionMessagePart.ToolPart,
  other: SessionMessagePart.ToolPart,
): boolean {
  return (
    one.type === other.type &&
    one.state === other.state &&
    isEqual(
      without(one.input, VARYING_INPUT),
      without(other.input, VARYING_INPUT),
    ) &&
    isEqual(one.errorText, other.errorText) &&
    isEqual(
      without(one.output, VARYING_OUTPUT),
      without(other.output, VARYING_OUTPUT),
    )
  );
}

function without(value: unknown, keys: string[]): unknown {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? omit(value as Record<string, unknown>, keys)
    : value;
}

import { mapEventIterator, ORPCError } from "@orpc/client";

import { whenInboxApplied } from "./crossing";
import { isStream, type LinkInterceptor } from "./link";

/** Where a stamped answer names the last inbox batch main had posted before giving it. */
const AT_SEQ = "__atInboxSeq__";

/** An answer from main, or an item of a stream it answered, with the inbox batch it follows. */
interface Stamped {
  [AT_SEQ]: number;
  answer: unknown;
}

/** An error's `data` as main gave it, with the inbox batch the error follows. */
interface StampedErrorData {
  [AT_SEQ]: number;
  data: unknown;
}

function isStamped(value: unknown): value is Stamped {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof Reflect.get(value, AT_SEQ) === "number" &&
    "answer" in value
  );
}

function isStampedErrorData(value: unknown): value is StampedErrorData {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof Reflect.get(value, AT_SEQ) === "number" &&
    "data" in value
  );
}

/** Whether `error` is an `ORPCError`, its code and data read as plain values. */
function isORPCError(error: unknown): error is ORPCError<string, unknown> {
  return error instanceof ORPCError;
}

/** `error` with `data` in place of its own, every other field kept. */
function withData(error: ORPCError<string, unknown>, data: unknown) {
  return new ORPCError(error.code, {
    data,
    defined: error.defined,
    message: error.message,
    status: error.status,
  });
}

/**
 * Main's interceptor on each answer it gives one run of the host, and on
 * each item of a stream it answers: stamps it with `postedSeq()`, the last
 * inbox batch main had posted to that run when it gave it. An error it
 * answers with, or a stream ends with, is stamped in its `data` where it
 * is an `ORPCError`, as every error is outside `throwWireErrors`.
 */
export function stampInboxSeq(postedSeq: () => number): LinkInterceptor {
  const stamp = (answer: unknown): Stamped => ({
    [AT_SEQ]: postedSeq(),
    answer,
  });
  const stampError = (error: unknown): unknown =>
    isORPCError(error)
      ? withData(error, {
          [AT_SEQ]: postedSeq(),
          data: error.data,
        } satisfies StampedErrorData)
      : error;
  return async ({ next }) => {
    let output: unknown;
    try {
      output = await next();
    } catch (error) {
      throw stampError(error);
    }
    return isStream(output)
      ? mapEventIterator(output, {
          error: (error) => Promise.resolve(stampError(error)),
          value: (item) => Promise.resolve(stamp(item)),
        })
      : stamp(output);
  };
}

/** `value` as main gave it, once this process's inbox has applied the batch it was stamped with. */
async function afterItsBatch(value: unknown): Promise<unknown> {
  if (!isStamped(value)) {
    return value;
  }
  await whenInboxApplied(value[AT_SEQ]);
  return value.answer;
}

/** `error` as main gave it, once this process's inbox has applied the batch it was stamped with. */
async function errorAfterItsBatch(error: unknown): Promise<unknown> {
  if (!isORPCError(error) || !isStampedErrorData(error.data)) {
    return error;
  }
  await whenInboxApplied(error.data[AT_SEQ]);
  return withData(error, error.data.data);
}

/**
 * The host's interceptor on each answer from main (`stampInboxSeq`): holds
 * it, each item of a stream main answered, and the error either ends with,
 * until the host's inbox has applied the batch it was stamped with, so a
 * read right after a call sees what main sent before answering.
 */
export const awaitInboxSeq: LinkInterceptor = async ({ next }) => {
  let output: unknown;
  try {
    output = await next();
  } catch (error) {
    throw await errorAfterItsBatch(error);
  }
  return isStream(output)
    ? mapEventIterator(output, {
        error: (error) => errorAfterItsBatch(error),
        value: (item) => afterItsBatch(item),
      })
    : afterItsBatch(output);
};

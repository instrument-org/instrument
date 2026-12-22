import { mapEventIterator } from "@orpc/client";

import { whenInboxApplied } from "./internal/inbox";
import { type LinkInterceptor } from "./link";

/** Where a stamped answer names the last inbox batch main had posted before giving it. */
const AT_SEQ = "__atInboxSeq__";

/** An answer from main, or an item of a stream it answered, with the inbox batch it follows. */
interface Stamped {
  [AT_SEQ]: number;
  answer: unknown;
}

function isStream(value: unknown): value is AsyncIteratorObject<unknown> {
  return (
    typeof value === "object" && value !== null && Symbol.asyncIterator in value
  );
}

function isStamped(value: unknown): value is Stamped {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof Reflect.get(value, AT_SEQ) === "number" &&
    "answer" in value
  );
}

/**
 * Main's interceptor on each answer it gives one run of the host, and on
 * each item of a stream it answers: stamps it with `postedSeq()`, the last
 * inbox batch main had posted to that run when it gave it.
 */
export function stampInboxSeq(postedSeq: () => number): LinkInterceptor {
  const stamp = (answer: unknown): Stamped => ({
    [AT_SEQ]: postedSeq(),
    answer,
  });
  return async ({ next }) => {
    const output = await next();
    return isStream(output)
      ? mapEventIterator(output, {
          error: (error) => Promise.resolve(error),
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

/**
 * The host's interceptor on each answer from main (`stampInboxSeq`): holds
 * it, and each item of a stream main answered, until the host's inbox has
 * applied the batch it was stamped with, so a read right after a call sees
 * what main sent before answering.
 */
export const awaitInboxSeq: LinkInterceptor = async ({ next }) => {
  const output = await next();
  return isStream(output)
    ? mapEventIterator(output, {
        error: (error) => Promise.resolve(error),
        value: (item) => afterItsBatch(item),
      })
    : afterItsBatch(output);
};

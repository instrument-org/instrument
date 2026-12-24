import { phoneRequestLine } from "@instrument-org/shared";
import { StoreId } from "@instrument-org/workspace/electron";
import { z } from "zod";

import { logger } from "./electron-logger";
import { watchKeyValueStore } from "./mac-native";

/** Where a phone puts its values, each under `timing.<its device id>`. */
const KEY_PREFIX = "timing.";

/** What the iPhone app sets each time it asks a computer to run a turn (its `KeyValueTiming`). */
const PhoneRequestSchema = z.object({
  /** When it asked, by the phone's clock: seconds since 1970. */
  at: z
    .number()
    .transform((seconds) => new Date(seconds * 1000))
    .pipe(z.date()),
  /** The message the turn answers. */
  id: StoreId.MessageSchema,
});

/** The phones' requests among the store's values, less any value not of their shape. */
function phoneRequestsIn(values: Record<string, unknown>) {
  return Object.entries(values).flatMap(([key, value]) => {
    const request = PhoneRequestSchema.safeParse(value);
    return key.startsWith(KEY_PREFIX) && request.success ? [request.data] : [];
  });
}

/**
 * Logs when each request a phone makes of a computer arrives by iCloud's
 * key-value store. The workspace logs the same request as it arrives through
 * the workspace's folder, with the same line (`log-phone-request.ts`), so the
 * log says which came first. A measurement alone: nothing acts on the value.
 *
 * Starts once a phone has used the workspace, and does nothing in a build not
 * signed for the store.
 */
export async function startPhoneRequestTiming({
  log = (line) => {
    logger.info(line);
  },
  watch = watchKeyValueStore,
  whenPhone,
}: {
  log?: (line: string) => void;
  watch?: typeof watchKeyValueStore;
  /** Answers true once a phone has used the open workspace. */
  whenPhone: () => Promise<boolean>;
}): Promise<void> {
  if (!(await whenPhone())) {
    return;
  }
  // iCloud can say again that a value it already gave has changed.
  const heard = new Set<string>();
  watch(({ kind, values }) => {
    const arrivedAt = new Date();
    const requests = phoneRequestsIn(values).filter(({ at, id }) => {
      const request = `${id} ${at.getTime()}`;
      const isNew = !heard.has(request);
      heard.add(request);
      return isNew;
    });
    if (kind === "held") {
      log(
        `Phone requests by key-value store: listening, ${requests.length} already there`,
      );
      return;
    }
    for (const { at, id } of requests) {
      log(
        phoneRequestLine({
          arrivedAt,
          askedAt: at,
          by: "key-value store",
          message: id,
        }),
      );
    }
  });
}

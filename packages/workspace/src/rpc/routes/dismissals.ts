import { eventIterator } from "@orpc/server";
import { z } from "zod";

import {
  DismissalSchema,
  readDismissals,
  writeDismissals,
} from "../../lib/dismissals";
import { changesTo } from "../../lib/live-changes";
import { base } from "../base";
import { liveRead } from "../live-read";
import { publisher } from "../publisher";

const DismissalsSchema = z.record(z.string(), DismissalSchema);

/** Every dismissal by its key, read again whenever any computer writes one. */
const liveListDismissalsRoute = base
  .output(eventIterator(DismissalsSchema))
  .handler(async function* ({ signal }) {
    yield* liveRead({
      changes: [changesTo("dismissal.changed", signal)],
      read: readDismissals,
    });
  });

/** Writes dismissals by key: several at once, as moving an earlier build's does. */
const setDismissalsRoute = base
  .input(z.object({ dismissals: DismissalsSchema }))
  .handler(async ({ input }) => {
    await writeDismissals(input.dismissals);
    publisher.publish("dismissal.changed", null);
  });

export const dismissals = {
  live: { list: liveListDismissalsRoute },
  set: setDismissalsRoute,
};

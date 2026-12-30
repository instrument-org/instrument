import {
  answerMissedRuns,
  missedRunsOfferFor,
  releaseMissedRunsOffer,
} from "@/electron-main/lib/missed-runs-offer";
import { base } from "@/electron-main/rpc/base";
import { publisher } from "@/electron-main/rpc/publisher";
import { liveRead } from "@instrument-org/workspace/rpc";
import { z } from "zod";

const live = {
  // Whether the asking window has this launch's message about missed
  // scheduled runs, for as long as it listens.
  offer: base.handler(async function* ({ signal }) {
    const window = Symbol("window");
    const changes = publisher.subscribe("missedRuns.offer", { signal });
    try {
      yield* liveRead({
        changes: [changes],
        read: () => missedRunsOfferFor(window),
      });
    } finally {
      releaseMissedRunsOffer(window);
    }
  }),
};

const answer = base
  .input(z.object({ answer: z.enum(["close", "run"]) }))
  .handler(({ input }) => {
    answerMissedRuns(input.answer);
  });

export const missedRuns = { answer, live };

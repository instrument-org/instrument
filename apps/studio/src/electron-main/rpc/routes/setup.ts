import { liveRead } from "@instrument-org/workspace/rpc";
import {
  answerSetupStep,
  backFromSetupStep,
  finishSetup,
  readSetupState,
  resetSetup,
  setupStateKnown,
} from "@/electron-main/lib/setup-state";
import {
  openPageAfterSetup,
  readPageAfterSetup,
} from "@/electron-main/lib/page-after-setup";
import { finishUpgradeIntro } from "@/electron-main/lib/upgrade-intros";
import { startSetupFacts } from "@/electron-main/lib/setup-facts";
import {
  gettingStartedAfterSetup,
  gettingStartedOnLastPage,
  makeGettingStartedAgain,
} from "@/electron-main/getting-started/make-getting-started";
import { base, devOnly } from "@/electron-main/rpc/base";
import { SetupStepSchema } from "@/shared/setup";
import { z } from "zod";

import { publisher } from "../publisher";

startSetupFacts();

const answer = base
  .input(z.object({ step: SetupStepSchema }))
  .handler(({ input }) => {
    answerSetupStep(input.step);
    if (input.step === "text-size") {
      finishUpgradeIntro("text-size");
    }
    gettingStartedAfterSetup();
    openPageAfterSetup();
  });

/** Back from `step` to the step before it, which setup asks again. */
const back = base
  .input(z.object({ step: SetupStepSchema }))
  .handler(({ input }) => {
    backFromSetupStep(input.step);
  });

const finish = base.handler(() => {
  finishSetup();
  gettingStartedAfterSetup();
  openPageAfterSetup();
});

/** Setup's last page is on screen, with nothing left but to finish. */
const lastPage = base.handler(() => {
  gettingStartedOnLastPage();
});

const live = {
  /** The page that opens when setup finishes, or null for none. */
  page: base.handler(async function* ({ signal }) {
    yield* liveRead({
      changes: [publisher.subscribe("setup.page-updated", { signal })],
      read: () => readPageAfterSetup(),
    });
  }),
  state: base.handler(async function* ({ signal }) {
    yield* liveRead({
      changes: [publisher.subscribe("setup.updated", { signal })],
      read: async () => {
        await setupStateKnown();
        return readSetupState();
      },
    });
  }),
};

const dev = {
  /** Forgets every answer, so setup runs again from its first step. */
  reset: devOnly.handler(() => {
    resetSetup();
  }),
  /**
   * Makes Getting started again from its content file, taking back the
   * groups and unsent drafts it made last time: one set however often.
   */
  makeGettingStartedAgain: devOnly.handler(() => makeGettingStartedAgain()),
};

export const setup = {
  answer,
  back,
  dev,
  finish,
  lastPage,
  live,
};

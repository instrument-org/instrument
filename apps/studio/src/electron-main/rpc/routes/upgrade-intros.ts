import { liveRead } from "@instrument-org/workspace/rpc";
import {
  claimUpdateMemoriesIntro,
  claimUpgradeIntro,
  dueUpgradeIntro,
  finishUpgradeIntro,
  replayUpgradeIntro,
} from "@/electron-main/lib/upgrade-intros";
import { base } from "@/electron-main/rpc/base";
import { publisher } from "@/electron-main/rpc/publisher";
import { UPGRADE_INTROS } from "@/shared/upgrade-intros";
import { z } from "zod";

const IntroIdSchema = z.enum(UPGRADE_INTROS.map((intro) => intro.id));

const live = {
  // The introduction this computer still owes the person; null when none is.
  due: base.handler(async function* ({ signal }) {
    const changes = publisher.subscribe("upgradeIntros.updated", { signal });
    yield* liveRead({ changes: [changes], read: () => dueUpgradeIntro() });
  }),
};

/** Whether this window may show the introduction; yes keeps the others from it. */
const claim = base
  .input(z.object({ id: IntroIdSchema }))
  .handler(({ input }) => claimUpgradeIntro(input.id));

/** Whether this window may show the Update memories chat's coach mark. */
const claimUpdateMemories = base.handler(() => claimUpdateMemoriesIntro());

const finish = base
  .input(z.object({ id: IntroIdSchema }))
  .handler(({ input }) => {
    finishUpgradeIntro(input.id);
  });

const replay = base
  .input(z.object({ id: IntroIdSchema }))
  .handler(({ input }) => {
    replayUpgradeIntro(input.id);
  });

export const upgradeIntros = {
  claim,
  claimUpdateMemories,
  finish,
  live,
  replay,
};

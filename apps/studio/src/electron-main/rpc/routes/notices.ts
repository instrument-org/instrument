import { liveRead } from "@instrument-org/workspace/rpc";
import {
  claimNoticeToast,
  dismissNotice,
  listNotices,
  markNoticesSeen,
  newTabDiskNotice,
  signedOutAccounts,
  stuckBuildNotice,
  updateCard,
} from "@/electron-main/lib/notices";
import { relaunchApp } from "@/electron-main/lib/relaunch";
import { base } from "@/electron-main/rpc/base";
import { publisher } from "@/electron-main/rpc/publisher";
import { z } from "zod";

const live = {
  // The notices from us Help shows.
  list: base.handler(async function* ({ signal }) {
    const changes = publisher.subscribe("notices.updated", { signal });
    yield* liveRead({ changes: [changes], read: () => listNotices() });
  }),
  // What a new tab says about a disk running out of room; null when there is
  // nothing to say.
  newTabDisk: base.handler(async function* ({ signal }) {
    const changes = publisher.subscribe("notices.updated", { signal });
    yield* liveRead({ changes: [changes], read: () => newTabDiskNotice() });
  }),
  // The service's notice that this build hasn't updated, which the Update
  // pill shows; null when there is none.
  stuckBuild: base.handler(async function* ({ signal }) {
    const changes = publisher.subscribe("notices.updated", { signal });
    yield* liveRead({
      changes: [changes],
      read: () => stuckBuildNotice() ?? null,
    });
  }),
  // The update this computer launched into, for the What's new card at the
  // sidebar's foot; null once it's dismissed.
  updateCard: base.handler(async function* ({ signal }) {
    const changes = publisher.subscribe("notices.updated", { signal });
    yield* liveRead({ changes: [changes], read: () => updateCard() });
  }),
  // The accounts signed out without the person asking, so the composer can
  // ask them to sign in again rather than to pick another model.
  signedOut: base.handler(async function* ({ signal }) {
    const changes = publisher.subscribe("notices.updated", { signal });
    yield* liveRead({ changes: [changes], read: () => signedOutAccounts() });
  }),
};

const dismiss = base
  .input(z.object({ id: z.string() }))
  .handler(({ input }) => {
    dismissNotice(input.id);
  });

const markSeen = base
  .input(z.object({ ids: z.array(z.string()) }))
  .handler(({ input }) => {
    markNoticesSeen(input.ids);
  });

/** Whether the window may toast this notice; yes records it. */
const claimToast = base
  .input(z.object({ id: z.string() }))
  .handler(({ input }) => claimNoticeToast(input.id));

/** Restarts the app for a notice that asks for it, once any running work is confirmed. */
const restart = base.handler(() =>
  relaunchApp({ beforeRestart: () => undefined }),
);

export const notices = {
  claimToast,
  dismiss,
  live,
  markSeen,
  restart,
};

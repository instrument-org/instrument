import { liveRead } from "@instrument-org/workspace/electron";
import {
  claimNoticeToast,
  dismissNotice,
  listNotices,
  markNoticesSeen,
  signedOutAccounts,
  stuckBuildNotice,
} from "@/electron-main/lib/notices";
import {
  claimInstrument3Card,
  instrument3Release,
} from "@/electron-main/lib/instrument-3";
import {
  cancelInstrument3Download,
  installInstrument3,
  instrument3InstallState,
  quitAndDownloadInstrument3,
} from "@/electron-main/lib/instrument-3-install";
import { base } from "@/electron-main/rpc/base";
import { publisher } from "@/electron-main/rpc/publisher";
import { z } from "zod";

const live = {
  // The notices from us the bell shows.
  list: base.handler(async function* ({ signal }) {
    const changes = publisher.subscribe("notices.updated", { signal });
    // How loud a signed-out account's notice is follows the default model.
    const preferences = publisher.subscribe("preferences.updated", { signal });
    yield* liveRead({
      changes: [changes, preferences],
      read: () => listNotices(),
    });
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
  // The 3.x release this Mac build can't update to by itself, once its feed
  // lists one, with where its install stands, which the Update pill offers
  // to install; null until then.
  instrument3: base.handler(async function* ({ signal }) {
    const changes = publisher.subscribe("notices.updated", { signal });
    const install = publisher.subscribe("instrument3.install", { signal });
    yield* liveRead({
      changes: [changes, install],
      read: () => {
        const release = instrument3Release();
        return release
          ? { ...release, install: instrument3InstallState() }
          : null;
      },
    });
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

/** Whether the window may open the 3.0 card by itself; yes, once per launch. */
const claimInstrument3 = base.handler(() => claimInstrument3Card());

/**
 * Downloads, checks and installs the new Instrument, then quits into it.
 * Answers once the install has started; the live read reports the rest.
 */
const installInstrument3Route = base.handler(({ context }) => {
  void installInstrument3({
    updaterStatus: context.appUpdater.getStatus()?.type,
  });
});

/** Stops the download of the new Instrument. */
const cancelInstrument3 = base.handler(() => {
  cancelInstrument3Download();
});

/** Quits and opens the new Instrument's download page. */
const quitAndDownloadInstrument3Route = base.handler(() =>
  quitAndDownloadInstrument3(),
);

export const notices = {
  cancelInstrument3,
  claimInstrument3,
  installInstrument3: installInstrument3Route,
  quitAndDownloadInstrument3: quitAndDownloadInstrument3Route,
  claimToast,
  dismiss,
  live,
  markSeen,
};

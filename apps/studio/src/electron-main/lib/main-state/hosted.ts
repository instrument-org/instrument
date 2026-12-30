import {
  isHostedFeatureAvailable,
  isPlatformSearchForEveryModel,
  lastReadAccount,
  nextHostedFeatureReset,
  onHostedFeaturesRecorded,
  readAccountState,
} from "@/electron-main/lib/hosted-features";
import { publisher } from "@/electron-main/rpc/publisher";
import { lastSignInChange } from "@/electron-main/stores/workspace/session";
import { hostedStateOf } from "@instrument-org/workspace/workspace-host-main";
import { type HostedState } from "@instrument-org/workspace/workspace-host-protocol";

import { readOnChange } from "./read-on-change";

/** The longest delay `setTimeout` keeps; a longer one fires at once. */
const LONGEST_TIMER_MS = 2 ** 31 - 1;

function hostedNow(): HostedState {
  return hostedStateOf({
    hosted: { isHostedFeatureAvailable, isPlatformSearchForEveryModel },
    models: {
      accountState: { lastRead: lastReadAccount, read: readAccountState },
    },
    signInChange: lastSignInChange,
  });
}

/**
 * Main's state of the platform's hosted features and the account, as the
 * host reads it: read again after each billing status read, each Instrument
 * sign-in or sign-out, and when a usage window the platform named comes
 * back, and after each call to main that may change it with no event
 * (`check`).
 */
export const hostedState = readOnChange<HostedState>({
  onChange: (readSoon) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Read again when the next window comes back, and then wait for the
    // one after; a timer that fires early waits again for the rest.
    const waitForReset = () => {
      clearTimeout(timer);
      const at = nextHostedFeatureReset();
      timer =
        at === undefined
          ? undefined
          : setTimeout(
              () => {
                readSoon();
                waitForReset();
              },
              Math.min(at - Date.now(), LONGEST_TIMER_MS),
            );
    };
    const changed = () => {
      readSoon();
      waitForReset();
    };
    waitForReset();
    const stops = [
      onHostedFeaturesRecorded(changed),
      publisher.subscribe("session.apiBearerToken.updated", changed),
    ];
    return () => {
      clearTimeout(timer);
      for (const stop of stops) {
        stop();
      }
    };
  },
  read: hostedNow,
  readChecked: hostedNow,
});

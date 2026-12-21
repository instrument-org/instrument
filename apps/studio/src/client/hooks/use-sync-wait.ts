import { SYNC_WAIT_MS } from "@/shared/icloud-file";
import { useEffect, useState } from "react";

/**
 * How long something on its way from iCloud Drive has been waited for:
 * `waiting` from when the screen first found it not here, `not-synced` once
 * it has waited `SYNC_WAIT_MS`, or at once while offline, and undefined
 * while nothing is waited for. `waitingFor` names what is waited for; the
 * wait starts over when it changes, which is how Try Again starts one afresh.
 */
export function useSyncWait({
  isOffline,
  waitingFor,
}: {
  isOffline: boolean;
  waitingFor: string | undefined;
}): "not-synced" | "waiting" | undefined {
  const [overFor, setOverFor] = useState<string>();
  if (waitingFor === undefined && overFor !== undefined) {
    setOverFor(undefined);
  }
  useEffect(() => {
    if (waitingFor === undefined) {
      return;
    }
    const timer = setTimeout(() => {
      setOverFor(waitingFor);
    }, SYNC_WAIT_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [waitingFor]);
  if (waitingFor === undefined) {
    return undefined;
  }
  return isOffline || overFor === waitingFor ? "not-synced" : "waiting";
}

import { rpcClient } from "@/client/rpc/client";
import { safe } from "@orpc/client";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

/**
 * Installs the staged update, and says whether the app is restarting for it.
 * Restarting from the press on, so each status on the way to the quit (the
 * staged build's, the check before installing, the install) reads as part of
 * the restart, and until the request comes back with anything but a quit or
 * the status turns to an error, which is how an install that fails after the request came
 * back (Squirrel.Mac's, on macOS) is told.
 */
export function useInstallUpdate(status: string | undefined) {
  const [restarting, setRestarting] = useState(false);
  const [seenStatus, setSeenStatus] = useState(status);
  if (seenStatus !== status) {
    setSeenStatus(status);
    if (status === "error") {
      setRestarting(false);
    }
  }
  const install = async () => {
    setRestarting(true);
    const outcome = await safe(rpcClient.preferences.quitAndInstall.call());
    const [error, result] = outcome;
    if (error || result.type !== "installing") {
      setRestarting(false);
    }
    return outcome;
  };
  return { install, restarting };
}

/**
 * Whether a status is one a restart the person started shows over: the build
 * still staged, the check before installing, and the install itself. A
 * download that supersedes the staged build shows as itself.
 */
export function showsAsRestarting(
  restarting: boolean,
  status: string | undefined,
) {
  return (
    restarting &&
    (status === "checking" ||
      status === "downloaded" ||
      status === "installing")
  );
}

/**
 * Whether installing will ask for the person's password, which a Linux package
 * does, so the button that starts it can say so first.
 */
export function useInstallAsksForPassword() {
  const { data } = useQuery(
    rpcClient.updates.installAsksForPassword.queryOptions({
      staleTime: Infinity,
    }),
  );
  return data ?? false;
}

/**
 * Whether a staged update installs by itself the next time the person steps
 * away (macOS and Windows), so the button only does it sooner.
 */
export function useInstallsUnattended() {
  const { data } = useQuery(
    rpcClient.updates.installsUnattended.queryOptions({
      staleTime: Infinity,
    }),
  );
  return data ?? false;
}

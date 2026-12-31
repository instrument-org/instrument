import { useNetworkStatus } from "@/client/hooks/use-network-status";
import { rpcClient } from "@/client/rpc/client";
import { type BellNotice } from "@/shared/notices";
import { useQuery } from "@tanstack/react-query";

/**
 * What the ?'s dot says, for what waits in Help: a problem (a crash, a hang
 * or a serious error waiting to be sent, or a critical notice, which stays until its cause is
 * gone or it is dismissed), something new (a notice not yet seen, or an update ready to
 * install), or nothing.
 */
export function helpDotOf({
  isUpdateReady,
  notices,
  problemCount,
}: {
  isUpdateReady: boolean;
  notices: readonly BellNotice[];
  problemCount: number;
}): "new" | "problem" | null {
  if (
    problemCount > 0 ||
    notices.some((notice) => notice.severity === "critical")
  ) {
    return "problem";
  }
  return isUpdateReady || notices.some((notice) => !notice.seen) ? "new" : null;
}

/**
 * The ?'s dot, from what Help has waiting. An update counts once it shows
 * as ready, which for one that installs by itself is after it has waited a
 * day (`showsReady` in create-app-updater.ts).
 */
export function useHelpDot(): "new" | "problem" | null {
  const { data: updateState } = useQuery(
    rpcClient.updates.live.status.experimental_liveOptions(),
  );
  const { data: problems = [] } = useQuery(
    rpcClient.problems.live.pending.experimental_liveOptions(),
  );
  const { data: notices = [] } = useQuery(
    rpcClient.notices.live.list.experimental_liveOptions(),
  );
  return helpDotOf({
    isUpdateReady:
      updateState?.type === "downloaded" && updateState.notifyUser === true,
    notices,
    problemCount: problems.length,
  });
}

/**
 * Whether the updater is on its way to a newer build: a download, even one
 * nobody sees, or a build ready to install, which may yet land by itself.
 */
export function isUpdateOnItsWay(status: string | undefined) {
  return (
    status !== undefined &&
    ["available", "downloading", "downloaded", "installing"].includes(status)
  );
}

/** The app's own trouble that shows in the sidebar, which its button says while the sidebar is away. */
export type AppAlert = "cant-reach" | "cant-update" | "offline" | "problem";

/**
 * The app's own trouble that waits in the sidebar, the most pressing first:
 * a warning for the connection or a build that can't update (the amber pills
 * in its top row and foot), then a problem the ? holds (a crash to report, a
 * critical notice). What is only new in Help (a notice, an update ready)
 * stays on the ?.
 */
export function useAppAlerts(): AppAlert[] {
  const network = useNetworkStatus();
  const { data: updateState } = useQuery(
    rpcClient.updates.live.status.experimental_liveOptions(),
  );
  const { data: stuckBuild } = useQuery(
    rpcClient.notices.live.stuckBuild.experimental_liveOptions(),
  );
  const help = useHelpDot();
  const alerts: AppAlert[] = [];
  if (network && network.status !== "online") {
    alerts.push(network.status === "offline" ? "offline" : "cant-reach");
  }
  if (stuckBuild && !isUpdateOnItsWay(updateState?.type)) {
    alerts.push("cant-update");
  }
  if (help === "problem") {
    alerts.push("problem");
  }
  return alerts;
}

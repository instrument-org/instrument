import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { APP_FLAVOR, PORTS } from "@instrument-org/shared";
import { useQuery } from "@tanstack/react-query";

type AppEnvironment = RPCOutput["debug"]["getAppEnvironment"];

/** Which build this window is, and what it talks to and reads from. */
export function useBuildFacts() {
  const { data: environment } = useQuery(
    rpcClient.debug.getAppEnvironment.queryOptions(),
  );
  const { data: appVersion } = useQuery(
    rpcClient.preferences.getAppVersion.queryOptions(),
  );
  const { data: workspace } = useQuery(
    rpcClient.workspaces.current.queryOptions(),
  );
  const { data: server } = useQuery(
    rpcClient.preferences.platformApiServer.queryOptions(),
  );

  const env =
    APP_FLAVOR.kind === "preview"
      ? "preview"
      : environment?.isPackaged === true
        ? "production"
        : "development";
  const name =
    APP_FLAVOR.kind === "preview"
      ? APP_FLAVOR.name
      : environment && instanceLabel(environment);
  const version =
    environment?.isPackaged === true ? appVersion?.version : undefined;
  const api = server && (server.label?.toLowerCase() ?? "production");
  const facts: [string, string | undefined][] = [
    ["env", env],
    [
      "build",
      environment && (environment.isPackaged ? "packaged" : "unpackaged"),
    ],
    ["name", APP_FLAVOR.kind === "preview" ? name : undefined],
    ["version", version],
    ["api", api],
    ["purpose", environment?.drivePurpose],
    ["worktree", environment?.worktree],
    [
      "workspace",
      workspace && `${workspace.name}${workspace.pinned ? " (pinned)" : ""}`,
    ],
    ["user data", environment?.userDataPath],
    ["debug port", environment?.debugPort?.toString()],
  ];
  return {
    driveColor: environment?.driveColor,
    env,
    name,
    /** The API server, where it isn't production. */
    otherApi: api === "production" ? undefined : api,
    rows: facts.filter(
      (fact): fact is [string, string] =>
        fact[1] !== undefined && fact[1] !== "",
    ),
    version,
  };
}

/**
 * Which of several dev instances this window is, for someone holding more than
 * one of them at once. A studio-drive purpose is the useful human description;
 * without one, the worktree, custom user data directory, and nonconventional
 * port provide the diagnostic identity.
 */
function instanceLabel({
  debugPort,
  drivePurpose,
  userData,
  worktree,
}: AppEnvironment) {
  if (drivePurpose) {
    return drivePurpose;
  }
  const where = [worktree, userData]
    .filter((part) => part !== undefined)
    .join("/");
  const port =
    debugPort === undefined || debugPort === PORTS.electronDebug
      ? undefined
      : debugPort.toString();
  return [where, port].filter((part) => part !== undefined && part).join(" ");
}

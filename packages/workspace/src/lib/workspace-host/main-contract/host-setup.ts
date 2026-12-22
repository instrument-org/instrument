import { type WorkspaceInput } from "../../../machines/workspace";
import { type ProxyRoute } from "../../system-proxy";
import { rowTable } from "../crossing";

/**
 * The plain values the workspace starts with, which main reads where it
 * runs: which app and device it runs as, its folders, and the programs it
 * runs. `reasoningEffort` and `tempFolders` are set by scripts and evals
 * that start a workspace, never by the app.
 */
export type StartValues = Pick<
  WorkspaceInput,
  | "appVersion"
  | "deviceId"
  | "knownFolders"
  | "legacyTasks"
  | "macAppsServer"
  | "macHelperBinPath"
  | "mxcExecPath"
  | "nativeSandbox"
  | "nodeExecEnv"
  | "outputDir"
  | "pnpmBinPath"
  | "reasoningEffort"
  | "registryDir"
  | "rootDir"
  | "runtimeDir"
  | "seatbeltHelperPath"
  | "systemSkillsDir"
  | "tempFolders"
  | "userDataDir"
  | "uutilsDir"
  | "uutilsOutsideSandbox"
  | "uvBinPath"
  | "workFoldersDir"
  | "workspaceDbFile"
  | "workspaceMachineDir"
>;

/** What the host process asks main to set itself up (H2-process-setup). */
export interface HostSetupService {
  /**
   * Main's programs on this computer by bundle id, of those asked for, as
   * the workspace's finder of installed apps answers (`registerInstalledApps`).
   */
  installedApps(bundleIds: string[]): Promise<string[]>;
  /** How a request to `origin` goes, by the system's proxy settings as main reads them. */
  proxyRoute(origin: string): Promise<ProxyRoute>;
  /**
   * The workspace's start values, with the PATH programs run with as main
   * has it (`programSearchPath`) and whether the login shell has answered
   * it yet; an inbox message carries the answer once it lands.
   */
  startValues(): Promise<{
    loginShellAnswered: boolean;
    programSearchPath: string;
    values: StartValues;
  }>;
}

/** How each of the host setup service's functions crosses. */
export const hostSetupRows = rowTable<HostSetupService>()({
  installedApps: "call",
  proxyRoute: "call",
  startValues: "call",
});

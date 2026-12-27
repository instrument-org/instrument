import fs from "node:fs";
import path from "node:path";

import { runCopier } from "../../lib/local-records/copier";
import { CopierClient } from "../../lib/local-records/copier-client";
import { channelPair } from "../../lib/local-records/copier-protocol";
import { installRecordsCopier } from "../../lib/local-records/held-copies";
import { openCopierDatabase } from "../../lib/local-records/sent-positions";
import { getWorkspaceConfig } from "../../lib/workspace-config";
import { workspaceLayout } from "../../lib/workspace-layout";

/**
 * Runs a copier for the test's workspace as the app does, in this process:
 * between the local copy in its machine folder, where its config has to have
 * the chats, and its `.instrument/`. Nothing is watched, so a change made in
 * the workspace folder is seen as something looks. Answers how to end it.
 */
export function copierHere(): () => void {
  const { deviceId, rootDir, workspaceMachineDir } = getWorkspaceConfig();
  const { dataDir } = workspaceLayout(rootDir);
  fs.mkdirSync(workspaceMachineDir, { recursive: true });
  // The launch writes the workspace's record before the copier starts.
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, "workspace.json"), "{}");
  const client = new CopierClient({
    connect: () => {
      const pair = channelPair();
      const copier = runCopier(
        {
          device: deviceId,
          folderDataDir: dataDir,
          machineDir: workspaceMachineDir,
        },
        pair.copier,
        {
          database: () =>
            openCopierDatabase(path.join(workspaceMachineDir, "workspace.db")),
          sendDelayMs: 0,
          steadyMs: 0,
          watch: false,
        },
      );
      return {
        ...pair.main,
        kill: () => {
          copier.close();
          pair.main.close();
        },
        onExit: () => undefined,
      };
    },
    device: deviceId,
    folderDataDir: dataDir,
    machineDir: workspaceMachineDir,
  });
  client.start();
  const uninstall = installRecordsCopier(client);
  return () => {
    uninstall();
    client.stop();
  };
}

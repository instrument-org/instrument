import { type SupportedMessagePort } from "@orpc/client/message-port";

import { installCopierFromMain } from "./copier-from-main";
import { forwardHostLogs } from "./host-logs";
import { awaitInboxSeq } from "./inbox-barrier";
import { overPort } from "./link";
import { mainClient, setMainClient } from "./main-client";
import { mainClientOver, mainLinkOver } from "./main-contract";
import { notServedYet } from "./not-served-yet";
import { setUpHostProcess } from "./process-setup";
import { type HostPortGrant } from "./protocol";
import { reportTreesToMain } from "./report-trees";
import { acceptShellPort } from "./shell-from-main";
import { rethrowWireErrors } from "./wire-error";
import { serveWindowPort } from "./window-ports";

/**
 * Takes a port main granted this host besides its control port, by the
 * name it was granted under (H1-host-boot): `main`, the host's calls to
 * main; `host`, main's calls to the workspace; a shell's; or a window's.
 */
export function acceptGrant(
  grant: Exclude<HostPortGrant, { name: "control" }>,
  port: SupportedMessagePort,
): void {
  switch (grant.name) {
    case "main": {
      const { client } = overPort(port, {
        interceptors: [rethrowWireErrors, awaitInboxSeq],
      });
      setMainClient(
        mainClientOver(
          mainLinkOver(client, (error) => {
            process.stderr.write(
              `Workspace host ${process.pid}: notices to main failed: ${String(error)}\n`,
            );
          }),
        ),
      );
      return;
    }
    case "shell": {
      acceptShellPort(port);
      return;
    }
    case "window": {
      serveWindowPort(port, grant.webContentsId);
      return;
    }
    default: {
      notServedYet(`boot.${grant.name}`)();
    }
  }
}

/**
 * Starts the workspace in this process, on control `start`
 * (H1-host-boot): the process set up, its logs and process trees reported
 * to main, the records copier over main, then the workspace's actor.
 */
export async function startInHost(): Promise<void> {
  const main = mainClient();
  await setUpHostProcess(main);
  forwardHostLogs(main);
  reportTreesToMain(main);
  installCopierFromMain(main);
  notServedYet("boot.start")();
}

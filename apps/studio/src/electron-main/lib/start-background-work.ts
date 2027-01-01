import { fromWireError } from "@instrument-org/workspace/workspace-host-main";

import { logger } from "./electron-logger";
import { followHost } from "./follow-host";
import { installPythonBaseInEachRun } from "./install-python-base";
import { whenChatListRead } from "./launch-list-read";
import { whenNoQuitUnderWay } from "./quit";
import { removeFormerRuntime } from "./runtime-dir";
import {
  againOnNextRun,
  hostClient,
  isWorkspaceNotStarted,
} from "./workspace-host-client";
import { onHostStarted } from "./workspace-host-runs";

/** Whether a run of the host has started the workspace's background work (`startBackgroundWork`). */
let backgroundStarted = false;

/**
 * What the workspace does in the background once it has started, set going
 * by the first run of its host process that does (`started`). Each run of
 * its host process after the first starts again what that run holds in its
 * memory alone (the look at another device's records) or may have left
 * half done (the Python packages, and the skills and the `soffice` link
 * where the run ended under them), and warms its shell process; what the
 * first run wrote stays. All but the look at another device's records
 * waits for the launch's first chat list (`whenChatListRead`), so none of
 * it takes the disk or the processor from the window coming up.
 */
export function startBackgroundWork(started: Promise<boolean>): void {
  void started.then(async (didStart) => {
    if (!didStart) {
      logger.warn("The workspace process stopped before the workspace started");
      return;
    }
    // Under a quit's teardown there is no time for any of it.
    await whenNoQuitUnderWay();
    if (backgroundStarted) {
      return;
    }
    backgroundStarted = true;
    const start = hostClient().internal.control.start;
    followHost(
      (host, signal) =>
        host.internal.control.start.startRecordArrivals(undefined, { signal }),
      {
        each: (error) => {
          logger.warn(
            "Could not look at another device's chat records",
            fromWireError(error),
          );
        },
        what: "the look at another device's chat records",
      },
    );
    await whenChatListRead();
    await whenNoQuitUnderWay();
    // In the background: a shell builds its mounts per command, so the bundled
    // skills appear in the shell for the first command after this lands. What
    // the runtime folder replaced, which nothing reads, goes after, the `bin`
    // links having been made before the workspace started.
    const skillsPrepared = againOnNextRun(() => start.prepareBundledSkills());
    skillsPrepared
      .catch((error: unknown) => {
        logger.warn("Could not prepare the bundled skills", error);
      })
      .then(() => removeFormerRuntime())
      .catch((error: unknown) => {
        logger.warn("Could not remove the former runtime folders", error);
      });
    // Only where they were prepared: a skill missing from the folder would
    // read as one no longer installed.
    skillsPrepared.then(
      () =>
        start.removeUnusedSkillEnvironments().catch((error: unknown) => {
          logger.warn("Could not remove unused skill environments", error);
        }),
      () => undefined,
    );
    // Each run's shell process, ahead of its first command.
    const warmShell = () => {
      start.warmShell().catch((error: unknown) => {
        if (!isWorkspaceNotStarted(error)) {
          logger.warn("Could not start the shell process", error);
        }
      });
    };
    warmShell();
    onHostStarted(warmShell);
    installPythonBaseInEachRun()
      // After it, so a first launch makes its downloads one at a time.
      .then(() => import("./download-speech-files"))
      .then(({ downloadSpeechFiles }) => downloadSpeechFiles())
      .catch((error: unknown) => {
        logger.warn("Could not look after the speech model and voices", error);
      });
    // The `soffice` a script finds on its PATH, where LibreOffice is
    // installed, since a launch may have made the `bin/` links anew.
    againOnNextRun(() => start.linkOfficeIfInstalled()).catch(
      (error: unknown) => {
        logger.warn("Could not link soffice", error);
      },
    );
  });
}

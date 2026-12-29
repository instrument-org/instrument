import { EventPublisher, type } from "@orpc/server";
import ms from "ms";
import { noop, sleep } from "radashi";

import { base } from "../../../rpc/base";
import { toWireError, type WireError } from "../../bash-worker/protocol";
import { closeAllAgentBrowserSessions } from "../../agent-browser-cleanup";
import {
  killAllBackgroundProcesses,
  listRunningBackgroundProcesses,
} from "../../background-processes";
import { stopBashWorker, warmBashWorker } from "../../bash-worker/client";
import { adoptProjectFolders } from "../../chat/adopt-project-folders";
import { stopAgentsForQuit } from "../../chat/stop-for-quit";
import { projectFoldersAdopted } from "../../chat/project-folders-file";
import { restoreProjectNames } from "../../chat/restore-project-names";
import { writeDataDirReadme } from "../../data-dir-readme";
import { linkOfficeIfInstalled } from "../../office/run";
import { prepareBundledSkills } from "../../prepare-bundled-skills";
import { ensurePythonBase } from "../../python-base";
import { removeUnusedSkillEnvironments } from "../../skill-environments";
import { chatRecords } from "../../records/chat-records";
import {
  startRecordArrivals,
  stopRecordArrivals,
} from "../../records/take-arrivals";
import { type WorkspacePlace } from "../../synced-store/held-stores";
import { stepFactsWritten } from "../../transcript/step-facts";
import { writesSettled } from "../../writes-under-way";
import { workspacePlaces } from "../../workspace-places";

/**
 * How long the quit waits for the facts of the shell calls it ended before
 * it disposes the records. Bounded, since a job the services' stop could not
 * end never settles its facts, and well inside the slack main gives the
 * disposal (`QUIT_TEARDOWN_SLACK_MS`).
 */
const STEP_FACTS_AT_QUIT_MS = ms("500 ms");

/**
 * How long the quit waits for the writes under way to the key files and the
 * workspace's JSON files, beside the records' disposal and as well inside
 * its slack: a keyring that asks the person first may never answer.
 */
const WRITES_AT_QUIT_MS = ms("1 second");

/**
 * The launch's upgrades of the workspace, each the workspace's own step of
 * that name, which main asks for in order (`upgradeWorkspace`) once the
 * records copier has looked and the run has started, which installs it here.
 */
const bootMigrations = {
  adoptProjectFolders: base
    .input(type<{ machineDir: string; place: WorkspacePlace }>())
    .handler(({ input }) => adoptProjectFolders(input)),
  projectFoldersAdopted: base
    .input(type<{ machineDir: string }>())
    .handler(({ input }) => projectFoldersAdopted(input.machineDir)),
  restoreProjectNames: base
    .input(type<WorkspacePlace>())
    .handler(({ input }) => restoreProjectNames(input)),
  writeDataDirReadme: base
    .input(type<{ rootDir: string }>())
    .handler(({ input }) => writeDataDirReadme(input.rootDir)),
};

/** What main starts in the workspace once it is up, each the workspace's own of that name. */
const start = {
  ensurePythonBase: base.handler(() => ensurePythonBase()),
  linkOfficeIfInstalled: base.handler(() => linkOfficeIfInstalled()),
  prepareBundledSkills: base.handler(() =>
    prepareBundledSkills(workspacePlaces()),
  ),
  removeUnusedSkillEnvironments: base.handler(() =>
    removeUnusedSkillEnvironments(),
  ),
  /**
   * Starts noticing another device's chat records (`startRecordArrivals`),
   * in the workspace's chats folder as its device, and answers each error
   * it meets as it goes, as it crosses (`toWireError`).
   */
  startRecordArrivals: base.handler(async function* ({ context, signal }) {
    const errors = new EventPublisher<{ error: WireError }>();
    const heard = errors.subscribe("error", { signal });
    const { chatsDir, deviceId } = workspacePlaces();
    void startRecordArrivals({
      chatsDir,
      device: deviceId,
      onError: (error) => {
        errors.publish("error", toWireError(error));
      },
      services: context.services,
    });
    yield* heard;
  }),
  warmShell: base.handler(() => {
    warmBashWorker();
  }),
};

/**
 * The workspace's part of the quit, each step one of the quit's stages and
 * run in their order: the agents stop while everything they use still
 * works, then their browser sessions close, then the services stop and, last,
 * the chat records are disposed.
 */
const quit = {
  /** Every agent browser session the workspace opened, closed (`closeAllAgentBrowserSessions`). */
  closeBrowserSessions: base.handler(() => closeAllAgentBrowserSessions()),
  /**
   * Every chat's records landed and synced (`chatRecords().dispose`), so
   * what the agents wrote as they stopped is on disk before the app goes.
   * First the facts of the shell calls the services' stop ended, which those
   * calls write as the stop reaches them (`stepFactsWritten`), waited for at
   * most `STEP_FACTS_AT_QUIT_MS`. Beside them, the keys, sign-ins and
   * connections being written (`writesSettled`), such as a token just
   * refreshed, whose service no longer takes the one before it.
   */
  disposeRecords: base.handler(async () => {
    const written = Promise.race([writesSettled(), sleep(WRITES_AT_QUIT_MS)]);
    await Promise.race([stepFactsWritten(), sleep(STEP_FACTS_AT_QUIT_MS)]);
    await chatRecords().dispose();
    await written;
  }),
  /**
   * The command and the agent's own label of each job still running in any
   * chat, oldest first (`listRunningBackgroundProcesses`).
   */
  runningJobs: base.handler(() =>
    listRunningBackgroundProcesses().map(({ command, explanation }) => ({
      command,
      ...(explanation === undefined ? {} : { explanation }),
    })),
  ),
  /** Every agent at work stopped (`stopAgentsForQuit`). */
  stopAgents: base.handler(({ context }) =>
    stopAgentsForQuit(context.services.workspace),
  ),
  /**
   * Agent-started servers and watchers ended, since they outlive the turn
   * that started them, then the shell's process and the watch on another
   * device's chat records. Answers within `BACKGROUND_PROCESS_TEARDOWN_MS`,
   * the one grace period every job's stop races, which main's call to it
   * at the quit is bounded by.
   */
  stopServices: base.handler(async () => {
    await killAllBackgroundProcesses().catch(noop);
    stopBashWorker();
    stopRecordArrivals();
  }),
};

/** Starting the workspace, its boot migrations, and stopping it at the quit. */
export const control = { bootMigrations, quit, start };

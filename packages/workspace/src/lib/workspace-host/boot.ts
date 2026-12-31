import { aiGatewayApp } from "@instrument-org/ai-gateway";
import { type SupportedMessagePort } from "@orpc/client/message-port";
import ms from "ms";

import { installReporter } from "../reporter";
import { type Snapshot } from "../snapshot";
import {
  installPlaces,
  workspacePlaces,
  workspacePlacesOf,
} from "../workspace-places";
import { installCopierFromMain } from "./copier-from-main";
import { hostCallContext, setHostContext } from "./host-context";
import { forwardHostLogs } from "./host-logs";
import {
  breadcrumbCalls,
  trackCallsForStalls,
  withCallBreadcrumbs,
} from "./host-rpc-interceptors";
import { hostRouter } from "./host-router";
import { hostStart } from "./host-start";
import { awaitInboxSeq } from "./inbox-barrier";
import { overPort, serveOnPort } from "./link";
import { mainClient, setMainClient } from "./main-client";
import {
  mainClientOver,
  type MainLink,
  mainLinkOver,
  servicesFromMain,
} from "./main-contract";
import { storedModelRoutesFromMain } from "./main-contract/models";
import { telemetryFromMain } from "./main-contract/telemetry";
import { mainState } from "./main-state";
import { reportErrorsSoFar, setUpHostProcess } from "./process-setup";
import { type HostPortGrant } from "./protocol";
import { reportTreesToMain } from "./report-trees";
import { acceptShellPort, setShellsFromMain } from "./shell-from-main";
import { startWorkspace } from "./start-workspace";
import { thisDevice } from "../chat/asks";
import { runningDevicesFolder } from "../local-records/held-copies";
import {
  forgetThenPublish,
  startAppSignInChecks,
} from "../apps/app-sign-in-check";
import { setAsideDamagedRecords } from "./damaged-records";
import { loadAppKeys } from "../apps/stored-keys";
import { loadAppSignIns } from "../apps/stored-sign-ins";
import { loadChatGPTAccounts } from "../model-access/chatgpt-account";
import { loadClaudeUsage } from "../model-access/claude-usage";
import { startDeviceConnections } from "../model-access/device-connections";
import { startDeviceModels } from "../model-access/device-models";
import { loadGrokAccounts } from "../model-access/grok-account";
import { setFirstMediaModels } from "../model-access/media-model";
import { findProjectFoldersWith } from "../chat/moved-project-folders";
import { followMovesAhead } from "../follow-moves";
import { loadModelCaches } from "../model-access/model-caches";
import { loadModelRoutes } from "../model-access/model-routes";
import { startMovingDefaultModel } from "../model-access/move-default-model";
import { loadProviderConnections } from "../model-access/provider-connections";
import { rethrowWireErrors, throwWireErrors } from "./wire-error";
import { serveWindowPort } from "./window-ports";

/** The host's link to main, once main granted its port. */
let mainLink: MainLink | undefined;
/** The host process's own setup, begun once main granted its link. */
let processSetUp: Promise<void> | undefined;

/**
 * Takes a port main granted this host besides its control port, by the
 * name it was granted under: `main`, the host's calls to main, through
 * which the host's logs, process trees and errors go to main from then on
 * (the reporter, `report`, tells main each error with the host's last calls
 * as its breadcrumbs), the agent's shell runs in processes main starts, and
 * the process begins setting itself up; `host`, main's calls to the workspace, served at once,
 * where a call that needs the running workspace answers
 * `WorkspaceNotStartedError` until it has started; a shell's; or a window's.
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
      mainLink = mainLinkOver(client, (error) => {
        process.stderr.write(
          `Workspace host ${process.pid}: notices to main failed: ${String(error)}\n`,
        );
      });
      const main = mainClientOver(mainLink);
      setMainClient(main);
      forwardHostLogs(main);
      const { captureException, reportUnseenError } = telemetryFromMain({
        client: main,
      });
      installReporter(withCallBreadcrumbs(captureException), reportUnseenError);
      reportErrorsSoFar();
      reportTreesToMain(main);
      setShellsFromMain(main);
      processSetUp = setUpHostProcess(main);
      // The start awaits it and answers its failure; until then, a failure
      // must not go unhandled.
      processSetUp.catch(() => undefined);
      return;
    }
    case "host": {
      serveOnPort(hostRouter, port, hostCallContext(), {
        interceptors: [throwWireErrors, trackCallsForStalls, breadcrumbCalls],
      });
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
      grant satisfies never;
    }
  }
}

/**
 * How long the start waits for main's state, which main posts in each run's
 * first inbox batch before it asks for the start, so it is there unless that
 * batch was lost.
 */
const MAIN_STATE_WAIT_MS = ms("30 seconds");

/** Settles once `state` has been sent whole; fails where it has not been in `waitMs`. */
function whenSentWhole<T extends object>(
  state: Snapshot<T>,
  waitMs: number,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      stop();
      reject(new Error(`Main's state did not arrive in ${ms(waitMs)}`));
    }, waitMs);
    const stop = state.subscribe(() => {
      stop();
      clearTimeout(timer);
      resolve();
    });
    try {
      // Throws until the value is sent whole.
      state.current();
    } catch {
      return;
    }
    stop();
    clearTimeout(timer);
    resolve();
  });
}

/**
 * Starts the workspace in this process, on control `start`: the process
 * set up, then, with main's start values and once main's state has arrived
 * whole (`MAIN_STATE_WAIT_MS`), the records copier over main, the places
 * its start values give (`installPlaces`), and the workspace's actor on the services the host builds of main's and the
 * model caches it keeps in the computer's folder (`servicesFromMain`), once
 * it has read them, the key files and the routes. Calls on the ports this
 * host serves reach that workspace from then on. A start that fails is reported by main,
 * which the failed answer reaches.
 */
export async function startInHost(): Promise<void> {
  const start = hostStart();
  if (!start || !mainLink || !processSetUp) {
    throw new Error(
      "The workspace was started before main granted the host its link",
    );
  }
  const main = mainClient();
  await processSetUp;
  const { setupAsks, values } = await main.hostSetup.startValues();
  await whenSentWhole(mainState, MAIN_STATE_WAIT_MS);
  installCopierFromMain(main, values);
  await setAsideDamagedRecords(values);
  // The chats are read in the local records the copier copies.
  installPlaces(workspacePlacesOf(values, { isCopied: true }));
  await followMovesAhead(values.workspaceMachineDir);
  const { keyFiles } = main.models;
  const [modelCaches] = await Promise.all([
    loadModelCaches({ log: console, userDataDir: values.userDataDir }),
    loadClaudeUsage(),
    loadProviderConnections(keyFiles),
    loadChatGPTAccounts({ keyFiles }),
    loadGrokAccounts({ keyFiles }),
    loadAppKeys(keyFiles),
    loadAppSignIns(keyFiles),
    loadModelRoutes(storedModelRoutesFromMain(main), console),
  ]);
  const services = servicesFromMain({
    main,
    modelCaches,
    start,
    state: mainState,
  });
  findProjectFoldersWith(services.files.pathOfFileId);
  const started = await startWorkspace({
    aiGatewayApp,
    launchedAt: start.launchedAt,
    places: workspacePlaces(),
    services,
  });
  setHostContext(started);
  const { apps, models } = started.services;
  startMovingDefaultModel(models, { setupAsks, state: mainState });
  void setFirstMediaModels(models);
  void forgetThenPublish(apps);
  startAppSignInChecks(apps);
  const thisDevicesFolder = {
    deviceId: thisDevice(),
    devicesDir: runningDevicesFolder().devicesDir,
  };
  startDeviceModels(models, thisDevicesFolder);
  startDeviceConnections(models, thisDevicesFolder);
}

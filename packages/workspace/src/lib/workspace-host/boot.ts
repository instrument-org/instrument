import { aiGatewayApp } from "@instrument-org/ai-gateway";
import { type SupportedMessagePort } from "@orpc/client/message-port";
import ms from "ms";

import { workspaceConfigOf } from "../workspace";
import { warmBashWorker } from "../bash-worker/client";
import { installReporter } from "../reporter";
import { nextMessageSettingChanged } from "../chat/next-message";
import { type Snapshot } from "../snapshot";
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
  configFromMain,
  mainClientOver,
  type MainLink,
  mainLinkOver,
} from "./main-contract";
import { mainState } from "./main-state";
import { setUpHostProcess } from "./process-setup";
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
import { setAsideDamagedConnections } from "../apps/stored-connections";
import { loadAppKeys } from "../apps/stored-keys";
import { loadAppSignIns } from "../apps/stored-sign-ins";
import { loadChatGPTAccounts } from "../model-access/chatgpt-account";
import { startDeviceModels } from "../model-access/device-models";
import { loadGrokAccounts } from "../model-access/grok-account";
import { loadModelCaches } from "../model-access/model-caches";
import { loadModelRoutes } from "../model-access/model-routes";
import {
  loadProviderConnections,
  tellMainConnections,
} from "../model-access/provider-connections";
import { rethrowWireErrors, throwWireErrors } from "./wire-error";
import { serveWindowPort } from "./window-ports";

/** The host's link to main, once main granted its port. */
let mainLink: MainLink | undefined;
/** The host process's own setup, begun once main granted its link. */
let processSetUp: Promise<void> | undefined;

/**
 * Takes a port main granted this host besides its control port, by the
 * name it was granted under: `main`, the host's calls to main, through
 * which the host's logs and process trees go to main from then on, the
 * agent's shell runs in processes main starts, and the process begins
 * setting itself up, so the boot migrations main asks for
 * before the start run with its error handlers in place; `host`, main's
 * calls to the workspace, served at once, so the boot migrations
 * answer before the start and a call that needs the running workspace
 * answers `WorkspaceNotStartedError` until then; a shell's; or a window's.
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
 * whole (`MAIN_STATE_WAIT_MS`), the records copier over main, the reporter
 * (`report`), which tells main each error with the host's last calls as
 * its breadcrumbs, and the workspace's actor on the one config the host
 * builds of main's services, its start values and the model caches it
 * keeps in the computer's folder, once it has read them, the key files
 * and the routes, then the agent's shell
 * ahead of its first command. Calls on the ports this host serves reach
 * that workspace from then on. A start that fails is reported by main,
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
  const { values } = await main.hostSetup.startValues();
  await whenSentWhole(mainState, MAIN_STATE_WAIT_MS);
  installCopierFromMain(main, values);
  const fromMain = configFromMain({ main, start, state: mainState });
  installReporter(withCallBreadcrumbs(fromMain.captureException));
  const [modelCaches] = await Promise.all([
    loadModelCaches({ log: console, userDataDir: values.userDataDir }),
    loadProviderConnections(fromMain.keyFiles),
    loadChatGPTAccounts(fromMain),
    loadGrokAccounts(fromMain),
    loadAppKeys(fromMain.keyFiles),
    loadAppSignIns(fromMain.keyFiles),
    setAsideDamagedConnections(values.workspaceMachineDir),
    loadModelRoutes(fromMain.storedModelRoutes, console),
  ]);
  tellMainConnections(fromMain.noteConnections);
  setHostContext(
    await startWorkspace({
      aiGatewayApp,
      config: workspaceConfigOf({ ...fromMain, ...values, ...modelCaches }),
      launchedAt: start.launchedAt,
    }),
  );
  // The standing suggestions are read again whenever the person turns
  // suggesting the next message on or off.
  let suggesting = mainState.current().preferences.maySuggestNextMessage;
  mainState.subscribe(({ preferences }) => {
    if (preferences.maySuggestNextMessage !== suggesting) {
      suggesting = preferences.maySuggestNextMessage;
      nextMessageSettingChanged();
    }
  });
  // Once the workspace can report, which a shell that fails to start does.
  warmBashWorker();
  void forgetThenPublish();
  startAppSignInChecks();
  startDeviceModels({
    deviceId: thisDevice(),
    devicesDir: runningDevicesFolder().devicesDir,
  });
}

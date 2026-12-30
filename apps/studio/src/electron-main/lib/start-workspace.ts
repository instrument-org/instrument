import { writeGuidesAs } from "../browser-view/page-guides";
import { openBookmarks } from "../bookmarks/serve-bookmarks";
import { openExtensionList } from "../browser-view/extensions";
import { type DeviceId } from "@instrument-org/workspace/device";
import { type CopierClient } from "@instrument-org/workspace/local-records";
import { StoreId } from "@instrument-org/workspace/schemas";
import { settleSentDrafts } from "@instrument-org/workspace/upgrade";
import {
  chooseLaunchDeviceId,
  localRecordsLayout,
} from "@instrument-org/workspace/launch";
import { workspaceLayout } from "@instrument-org/workspace/layout";

import {
  sessionCookiesRestored,
  startBrowserExtensions,
} from "../browser-view/guest-session";
import { askedDraftCarries } from "../drafts/asked-draft-carries";
import { linkTitlesReader } from "../browser-view/link-titles";
import { draftsReader } from "../drafts/follow-sent-drafts";
import {
  isSendingAskedDraft,
  startSendingAskedDrafts,
} from "../drafts/send-asked-drafts";
import { settleSends } from "../drafts/settle-sent-drafts";
import {
  applyDraftOpsInMain,
  lastDraftCopyAt,
  openDrafts,
  watchDrafts,
} from "../drafts/serve-drafts";
import { getAppWindow, listChatFromPhone } from "../windows/app-window";
import { startAppIconAttention } from "./app-icon-attention";
import { startTabGroupsFile } from "../windows/tab-groups-file";
import { revealChat } from "../windows/reveal-chat";
import {
  markTurnFromPhone,
  startAgentCompletionNotifications,
  unmarkTurnFromPhone,
} from "./agent-completion-notifications";
import { startAppUse } from "./app-use";
import { askOnceChatFinished } from "./feedback-question";
import { timeBootStep, timeBootStepSync } from "./boot-timing";
import { connectionsReader } from "./connections-reader";
import { createWorkspaceActor } from "./create-workspace-actor";
import {
  startDeviceStatus,
  whenOtherDeviceUsesWorkspace,
  whenPhoneUsesWorkspace,
} from "./device-status";
import { startPhoneRequestTiming } from "./phone-request-timing";
import { captureServerException } from "./capture-server-exception";
import { logger } from "./electron-logger";
import { type AgentReader, followAgent } from "./follow-agent";
import { checkDisks } from "./notices";
import {
  getWorkspaceFolder,
  workspaceMachineDir,
} from "./get-workspace-folder";
import { describeLaunchDevice, machineStateDevice } from "./launch-device-id";
import { quitsWithLastWindow } from "./quit";
import { adoptFinderViewOnce } from "./finder-view";
import { logWorkspacePlace } from "./workspace-cloud";
import { noteStarting, startRun } from "./workspace-run";
import { platformRefusalsReader } from "./platform-refusals";
import { projectFolderReader } from "./follow-move";
import {
  againOnNextRun,
  hostClient,
  isWorkspaceNotStarted,
} from "./workspace-host-client";
import { workspaceProcessStoppedAt } from "./workspace-host";
import { startSchedules } from "../schedules/start-schedules";
import { awakeHoldReader } from "./awake-hold";
import { startTray } from "../tray/tray";

let starting: Promise<void> | undefined;

/** The device this app run writes as, once chosen. */
let deviceIdOfRun: DeviceId | undefined;

/** Main's starters of the workspace that finished this app run, by name (`startOnce`). */
const startersDone = new Set<string>();

/** Who reads what the workspace tells main (`followAgent`), as the starters add them. */
const agentReaders: AgentReader[] = [];

/**
 * Runs `start`, one of main's starters of the workspace, once for the app's
 * run: a start that failed and is asked for again skips each starter that
 * finished before it failed, whose listeners and timers are up already,
 * and runs the one that threw again.
 */
function startOnce(starter: string, start: () => unknown): void {
  if (startersDone.has(starter)) {
    return;
  }
  start();
  startersDone.add(starter);
}

/** `startOnce` for a starter timed as the boot step `step`. */
function startStepOnce(step: string, start: () => unknown): void {
  startOnce(step, () => timeBootStepSync(step, start));
}

let markActorStarted: () => void = () => undefined;
const actorStarted = new Promise<void>((resolve) => {
  markActorStarted = resolve;
});

/**
 * Settles once the workspace's actor is up, or its host stopped before it
 * was, which is when its stores (the projects among them) can be read. A
 * link that launches the app is read before that.
 */
export function whenWorkspaceActorStarted(): Promise<void> {
  return actorStarted;
}

let browserSession: Promise<void> | undefined;

/**
 * Opens the in-app browser's session once, before any window's tab loads a
 * page: its extensions on, since a window's extension buttons ask for them
 * as soon as a tab's row is drawn, and the restore of the session cookies
 * the last run kept begun, not waited for: a page's requests wait for the
 * cookies on their own. Both are in the workspace's machine folder, so the
 * launch does this while the workspace starts.
 */
export function startBrowserSession(): Promise<void> {
  browserSession ??= (async () => {
    timeBootStepSync("startBrowserExtensions", startBrowserExtensions);
    void timeBootStep("restoreSessionCookies", sessionCookiesRestored);
  })().catch((error: unknown) => {
    browserSession = undefined;
    throw error;
  });
  return browserSession;
}

/**
 * Starts the workspace the process placed, once: the device it writes as,
 * its host process, the bookmarks and drafts kept in it, and the
 * notifications its chats send. Settles once main's side is up, without waiting for the host's workspace to start
 * (`whenWorkspaceActorStarted`). At launch for a workspace that has a
 * folder, while the windows come up, and from setup's folder step once it
 * has placed one. A start that fails can be asked for again, which keeps
 * the device it chose and runs only the starters that had not finished
 * (`startOnce`); the host's own start is `createWorkspaceActor`'s to retry.
 */
export function startWorkspace(): Promise<void> {
  starting ??= (async () => {
    await startBrowserSession();
    // Chosen before the workspace starts, which writes every chat record
    // under it.
    deviceIdOfRun ??= await timeBootStep("chooseDeviceId", () =>
      chooseLaunchDeviceId({
        held: machineStateDevice(),
        log: (message) => {
          logger.info(message);
        },
        machineDir: workspaceMachineDir(),
      }),
    );
    const deviceId = deviceIdOfRun;
    startOnce("logWorkspacePlace", logWorkspacePlace);
    const { recordsCopier, started } = await timeBootStep(
      "createWorkspaceActor",
      () => createWorkspaceActor(deviceId),
    );
    // Written in the local copy, which the copier's start set up.
    startOnce("describeLaunchDevice", () => describeLaunchDevice(deviceId));
    void started.then(markActorStarted);
    // Not waited for: a window that loads before they are read starts with
    // none and is sent them once they are, and a change it makes meanwhile
    // waits for them. On a synced folder after a restart, reading them has
    // taken most of a minute.
    startOnce("serveBookmarks", () =>
      timeBootStep("serveBookmarks", () => openBookmarks(deviceId)),
    );
    startOnce("openExtensionList", () => openExtensionList(deviceId));
    startOnce("writeGuidesAs", () => {
      writeGuidesAs(deviceId);
    });
    // Lists this computer's open tab groups in the workspace, for its other
    // computers to open a copy of from History.
    startStepOnce("startTabGroupsFile", () => {
      startTabGroupsFile(deviceId);
    });
    await timeBootStep("adoptFinderView", adoptFinderViewOnce);
    startStepOnce("openDrafts", () => {
      openDrafts(deviceId, {
        onClaimsLeft: (only) =>
          void settleSendsOf(deviceId, recordsCopier, { only }),
        onDiskFull: () =>
          void checkDisks({ saveFailedIn: getWorkspaceFolder() }),
      });
    });
    startOnce("settleLaunchSends", () =>
      settleSendsOf(deviceId, recordsCopier),
    );
    // Says in the workspace whether this computer is awake to answer, for a
    // phone choosing which computer sends its draft.
    startStepOnce("startDeviceStatus", () =>
      startDeviceStatus({
        chatsStopped: () => workspaceProcessStoppedAt() !== undefined,
        countBusy: async () =>
          (await hostClient().workspace.chats.agentStatus.aliveAgentCount())
            .count,
        deviceId,
      }),
    );
    // A draft a phone asked this computer to send, on the chat's own model,
    // or a new chat's on the default (`message.create`).
    startStepOnce("startSendingAskedDrafts", () =>
      startSendingAskedDrafts({
        apply: applyDraftOpsInMain,
        carries: (draft) =>
          askedDraftCarries(draft, {
            chatTitle: async (id) =>
              (await hostClient().workspace.chats.byId({ id }))?.title,
            folders: async () =>
              (await hostClient().workspace.window.ensure()).folders,
            rootDir: getWorkspaceFolder(),
          }),
        deviceId,
        // A run of the host that ends under it leaves nothing to say
        // whether the message was written, for the next opening to read.
        mayBeSent: isWorkspaceNotStarted,
        send: async ({ asks, chatId, draftId, projectId, viewing, words }) => {
          try {
            // Asked again, the same draft makes no second message.
            const { answered } = await againOnNextRun(() => {
              markTurnFromPhone(chatId);
              return hostClient().workspace.message.create({
                ...(asks ? { asks } : {}),
                fromDraft: draftId,
                id: chatId,
                prompt: words,
                ...(projectId ? { project: projectId } : {}),
                ...(viewing ? { viewing } : {}),
              });
            });
            if (answered) {
              unmarkTurnFromPhone(chatId);
            }
          } catch (error) {
            unmarkTurnFromPhone(chatId);
            throw error;
          }
        },
        showChat: listChatFromPhone,
        startChat: async (words) => {
          const { id } = await hostClient().workspace.chats.ensure({
            firstWords: words,
            sessionId: StoreId.newSessionId(),
          });
          return id;
        },
        watch: watchDrafts,
      }),
    );
    startStepOnce("startAgentCompletionNotifications", () =>
      agentReaders.push(
        startAgentCompletionNotifications({
          // With no window, a notification's click opens one where the app
          // stays running; elsewhere no window means the app is quitting.
          canRevealChat: () =>
            !quitsWithLastWindow() || getAppWindow() !== null,
          deviceId,
          onFinished: askOnceChatFinished,
          revealChat,
          whenOtherDevice: () => whenOtherDeviceUsesWorkspace(deviceId),
          whenPhone: whenPhoneUsesWorkspace,
        }),
      ),
    );
    startOnce("startPhoneRequestTiming", () =>
      startPhoneRequestTiming({ whenPhone: whenPhoneUsesWorkspace }),
    );
    startStepOnce("startAppIconAttention", () => {
      startAppIconAttention({ appWindow: getAppWindow });
    });
    // Chats this computer runs on a schedule, each run a turn of its own.
    startStepOnce("startSchedules", () =>
      agentReaders.push(startSchedules({ deviceId })),
    );
    startStepOnce("followAgent", () => {
      followAgent([
        draftsReader({
          apply: applyDraftOpsInMain,
          settle: (claimedBefore) =>
            settleSendsOf(deviceId, recordsCopier, { claimedBefore }),
        }),
        ...agentReaders,
        awakeHoldReader,
        connectionsReader,
        linkTitlesReader,
        platformRefusalsReader,
        projectFolderReader,
      ]);
    });
    startStepOnce("startAppUse", () => {
      startAppUse();
    });
    startStepOnce("startTray", () => {
      startTray({ deviceId, revealChat });
    });
    startStepOnce("startRun", () => {
      startRun();
    });
  })().catch((error: unknown) => {
    starting = undefined;
    throw error;
  });
  noteStarting(starting);
  return starting;
}

/**
 * The end of a launch: its windows put up while the workspace starts
 * (`started`), then main's routes served (`serveRoutes`) once that start is
 * done, so nothing a window asks of main reads the workspace before the
 * drafts are moved in and the records copier is up. A start that fails
 * fails the launch, which ends it (`handleBootFailure`), with main's routes never served.
 *
 * A quit asked while the windows are up and the workspace's own quit is not
 * set up yet waits, and is asked again once it is (`quits.handled`), which
 * the start does as it forks the workspace's host: the quit then goes
 * through its question, Keep running and teardown, and an unattended one tears down without asking. Where the start
 * ends without setting it up, the quit is asked again once main's routes
 * are served.
 */
export async function openWindowsWhileStarting({
  openWindows,
  quits,
  serveRoutes,
  started,
}: {
  openWindows: () => void;
  quits: QuitsWhileStarting;
  serveRoutes: () => Promise<void>;
  started: Promise<void> | undefined;
}): Promise<void> {
  const held = { quit: false };
  const askAgain = () => {
    if (held.quit) {
      held.quit = false;
      quits.app.quit();
    }
  };
  const holdQuit = (event: { preventDefault: () => void }) => {
    if (quits.isHandled()) {
      return;
    }
    event.preventDefault();
    held.quit = true;
  };
  if (started) {
    quits.app.on("before-quit", holdQuit);
    void quits.handled.then(askAgain);
  }
  try {
    openWindows();
    if (started) {
      await started;
    }
    await serveRoutes();
  } finally {
    quits.app.off("before-quit", holdQuit);
  }
  askAgain();
}

/** The app's quits, as `openWindowsWhileStarting` holds one asked while the workspace starts. */
type QuitsWhileStarting = {
  app: {
    off: (
      event: "before-quit",
      listener: (event: { preventDefault: () => void }) => void,
    ) => void;
    on: (
      event: "before-quit",
      listener: (event: { preventDefault: () => void }) => void,
    ) => void;
    quit: () => void;
  };
  /** Settles once a quit goes through the workspace's own quit (`whenWorkspaceQuitIsHandled`). */
  handled: Promise<void>;
  /** Whether a quit now goes through the workspace's own quit (`workspaceQuitIsHandled`). */
  isHandled: () => boolean;
};

/**
 * Finishes or gives back each draft on its way, by what its chat's records
 * say (`settleSends`), once the drafts are read and the copier's first look
 * has taken in what the workspace folder had. In the background: until then
 * a draft on its way is in no window's list or box. The launch's own
 * settling reads the records here, since it runs whether or not a run of
 * the host starts. Any other, as the workspace's word is heard again
 * (`claimedBefore`) or as a window goes (`only`, what it was sending), asks
 * the run up for each chat's messages, which folds the chat's records on its
 * own thread and knows what it is sending now.
 */
async function settleSendsOf(
  deviceId: DeviceId,
  records: Pick<CopierClient, "lookedOnce">,
  later?: { claimedBefore: number } | { only: readonly string[] },
) {
  const rootDir = getWorkspaceFolder();
  try {
    const settled = await settleSends({
      apply: applyDraftOpsInMain,
      ...later,
      deviceId,
      isBeingSent: isSendingAskedDraft,
      lastCopyAt: lastDraftCopyAt,
      lookedOnce: () => records.lookedOnce(),
      settle: (drafts) =>
        settleSentDrafts({
          chatsDir: localRecordsLayout(workspaceMachineDir()).chatsDir,
          deviceId,
          drafts,
          folderChatsDir: workspaceLayout(rootDir).chatsDir,
          ...(later === undefined
            ? {}
            : {
                messagesIn: (chatId) =>
                  hostClient().internal.chats.draftMessagesIn({ chatId }),
              }),
        }),
      watch: watchDrafts,
    });
    if (settled.finished.length > 0) {
      logger.info(
        `Drafts: finished sending ${settled.finished.join(", ")}, whose messages were already written`,
      );
    }
    if (settled.released.length > 0) {
      logger.info(
        `Drafts: gave back ${settled.released.join(", ")}, whose chats hold no message from them`,
      );
    }
  } catch (error) {
    captureServerException(error);
  }
}

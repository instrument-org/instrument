import { writeGuidesAs } from "../browser-view/page-guides";
import { openBookmarks } from "../bookmarks/serve-bookmarks";
import { call } from "@orpc/server";
import {
  chatModelURI,
  type CopierClient,
  type DeviceId,
  draftMessagesIn,
  localRecordsLayout,
  settleSentDrafts,
  StoreId,
  turnEnds,
  turnEndsElsewhere,
  workspaceRouter,
} from "@instrument-org/workspace/electron";
import { workspaceLayout } from "@instrument-org/workspace/layout";

import {
  sessionCookiesRestored,
  startBrowserExtensions,
} from "../browser-view/guest-session";
import { askedDraftCarries } from "../drafts/asked-draft-carries";
import { startReplyLinkTitles } from "../browser-view/link-titles";
import { startFinishingAnsweredDrafts } from "../drafts/finish-answered-drafts";
import { startSendingAskedDrafts } from "../drafts/send-asked-drafts";
import { settleSentDraftsAtLaunch } from "../drafts/settle-sent-drafts";
import {
  applyDraftOpsInMain,
  openDrafts,
  watchDrafts,
} from "../drafts/serve-drafts";
import { effectiveDefaultModelURI } from "./set-default-model";
import { getAppWindow, listChatFromPhone } from "../windows/app-window";
import { startAppIconAttention } from "./app-icon-attention";
import { startTabGroupsFile } from "../windows/tab-groups-file";
import { revealChat } from "../windows/reveal-chat";
import {
  markTurnFromPhone,
  startAgentCompletionNotifications,
  unmarkTurnFromPhone,
} from "./agent-completion-notifications";
import { askOnceChatFinished } from "./feedback-question";
import { timeBootStep, timeBootStepSync } from "./boot-timing";
import { createWorkspaceActor } from "./create-workspace-actor";
import { startDeviceStatus, whenPhoneUsesWorkspace } from "./device-status";
import { startPhoneRequestTiming } from "./phone-request-timing";
import { captureServerException } from "./capture-server-exception";
import { logger } from "./electron-logger";
import { checkDisks } from "./notices";
import {
  getWorkspaceFolder,
  workspaceMachineDir,
} from "./get-workspace-folder";
import { chooseLaunchDeviceId, describeLaunchDevice } from "./launch-device-id";
import { quitsWithLastWindow } from "./quit";
import { adoptFinderViewOnce } from "./finder-view";
import { logWorkspacePlace } from "./workspace-cloud";
import { startRun } from "./workspace-run";
import { startSchedules } from "../schedules/start-schedules";
import { startTray } from "../tray/tray";

let starting: Promise<void> | undefined;

let markActorStarted: () => void = () => undefined;
const actorStarted = new Promise<void>((resolve) => {
  markActorStarted = resolve;
});

/**
 * Settles once the workspace's actor is up, which is when its stores (the
 * projects among them) can be read. A link that launches the app is read
 * before that.
 */
export function whenWorkspaceActorStarted(): Promise<void> {
  return actorStarted;
}

/**
 * Starts the workspace the process placed, once: the device it writes as,
 * its actor, the bookmarks and drafts kept in it, and the notifications its
 * chats send. At launch for a workspace that has a folder, and from setup's
 * folder step once it has placed one. A start that fails can be asked for
 * again.
 */
export function startWorkspace(): Promise<void> {
  starting ??= (async () => {
    // Chosen before the workspace starts, which writes every chat record
    // under it.
    const deviceId = await timeBootStep("chooseDeviceId", chooseLaunchDeviceId);
    void logWorkspacePlace();
    const {
      actor: workspaceRef,
      recordsCopier,
      workspaceConfig,
    } = await timeBootStep("createWorkspaceActor", () =>
      createWorkspaceActor(deviceId),
    );
    // Written in the local copy, which the actor's start set up.
    void describeLaunchDevice(deviceId);
    markActorStarted();
    // Not waited for: a window that loads before they are read starts with
    // none and is sent them once they are, and a change it makes meanwhile
    // waits for them. On a synced folder after a restart, reading them has
    // taken most of a minute.
    void timeBootStep("serveBookmarks", () => openBookmarks(deviceId));
    writeGuidesAs(deviceId);
    // Lists this computer's open tab groups in the workspace, for its other
    // computers to open a copy of from History.
    timeBootStepSync("startTabGroupsFile", () => {
      startTabGroupsFile(deviceId);
    });
    await timeBootStep("adoptFinderView", adoptFinderViewOnce);
    timeBootStepSync("openDrafts", () => {
      openDrafts(deviceId, {
        onDiskFull: () => void checkDisks({ saveFailed: true }),
      });
    });
    void settleLaunchSends(deviceId, recordsCopier);
    // Their session is in the workspace's machine folder, and a window's
    // extension buttons ask for them as soon as a tab's row is drawn.
    timeBootStepSync("startBrowserExtensions", startBrowserExtensions);
    // Not waited for: a page's requests wait for the cookies on their own.
    void timeBootStep("restoreSessionCookies", sessionCookiesRestored);
    // A draft a phone asked this computer to send, which it sends on the
    // chat's own model, or a new chat's on the default, as a window would.
    const context = { workspaceConfig, workspaceRef };
    // Says in the workspace whether this computer is awake to answer, for a
    // phone choosing which computer sends its draft.
    timeBootStepSync("startDeviceStatus", () =>
      startDeviceStatus({
        countBusy: async () =>
          (
            await call(
              workspaceRouter.chats.agentStatus.aliveAgentCount,
              undefined,
              { context },
            )
          ).count,
        deviceId,
      }),
    );
    timeBootStepSync("startSendingAskedDrafts", () =>
      startSendingAskedDrafts({
        apply: applyDraftOpsInMain,
        carries: (draft) =>
          askedDraftCarries(draft, {
            chatTitle: async (id) =>
              (await call(workspaceRouter.chats.byId, { id }, { context }))
                ?.title,
            folders: async () =>
              (
                await call(workspaceRouter.window.ensure, undefined, {
                  context,
                })
              ).folders,
            rootDir: getWorkspaceFolder(),
          }),
        deviceId,
        send: async ({ asks, chatId, draftId, projectId, viewing, words }) => {
          const modelURI =
            (await chatModelURI(chatId)) ?? (await effectiveDefaultModelURI());
          if (!modelURI) {
            throw new Error("No model is chosen to send with");
          }
          markTurnFromPhone(chatId);
          try {
            await call(
              workspaceRouter.message.create,
              {
                ...(asks ? { asks } : {}),
                fromDraft: draftId,
                id: chatId,
                modelURI,
                prompt: words,
                ...(projectId ? { project: projectId } : {}),
                ...(viewing ? { viewing } : {}),
              },
              { context },
            );
          } catch (error) {
            unmarkTurnFromPhone(chatId);
            throw error;
          }
        },
        showChat: listChatFromPhone,
        startChat: async (words) => {
          const { id } = await call(
            workspaceRouter.chats.ensure,
            { firstWords: words, sessionId: StoreId.newSessionId() },
            { context },
          );
          return id;
        },
        watch: watchDrafts,
      }),
    );
    // A draft this computer sent is kept until the turn its message started
    // ends, whichever window sent it.
    timeBootStepSync("startFinishingAnsweredDrafts", () =>
      startFinishingAnsweredDrafts({
        apply: applyDraftOpsInMain,
        deviceId,
        messagesIn: draftMessagesIn,
        turnEnds,
        watch: watchDrafts,
      }),
    );
    // A message sent to another computer settles when its turn there ends.
    timeBootStepSync("startFinishingDraftsAnsweredElsewhere", () =>
      startFinishingAnsweredDrafts({
        apply: applyDraftOpsInMain,
        deviceId,
        messagesIn: draftMessagesIn,
        turnEnds: turnEndsElsewhere,
        watch: watchDrafts,
      }),
    );
    // Links to hosted pages in a reply read as the pages' titles, whichever
    // computer ran the turn.
    timeBootStepSync("startReplyLinkTitles", () => {
      for (const ends of [turnEnds, turnEndsElsewhere]) {
        startReplyLinkTitles({
          messagesIn: (ended) =>
            call(
              workspaceRouter.message.list,
              { id: ended.id, sessionId: ended.sessionId },
              { context: { workspaceConfig, workspaceRef } },
            ),
          turnEnds: ends,
        });
      }
    });
    timeBootStepSync("startAgentCompletionNotifications", () =>
      startAgentCompletionNotifications({
        // With no window, a notification's click opens one where the app stays
        // running; elsewhere no window means the app is quitting.
        canRevealChat: () => !quitsWithLastWindow() || getAppWindow() !== null,
        deviceId,
        onFinished: askOnceChatFinished,
        revealChat,
        whenPhone: whenPhoneUsesWorkspace,
        workspaceConfig,
        workspaceRef,
      }),
    );
    void startPhoneRequestTiming({ whenPhone: whenPhoneUsesWorkspace });
    timeBootStepSync("startAppIconAttention", () => {
      startAppIconAttention({ appWindow: getAppWindow });
    });
    // Chats this computer runs on a schedule, each run a turn of its own.
    timeBootStepSync("startSchedules", () => {
      startSchedules({ deviceId, revealChat, workspaceRef });
    });
    timeBootStepSync("startTray", () => {
      startTray({ deviceId, revealChat });
    });
    timeBootStepSync("startRun", () =>
      startRun({ workspaceConfig, workspaceRef }),
    );
  })().catch((error: unknown) => {
    starting = undefined;
    throw error;
  });
  return starting;
}

/**
 * Finishes or gives back each draft a launch finds on its way, by what its
 * chat's records say, once the drafts are read and the copier's first look
 * has taken in what the workspace folder had. In the background: until
 * then a draft on its way is in no window's list or box.
 */
async function settleLaunchSends(
  deviceId: DeviceId,
  records: Pick<CopierClient, "lookedOnce">,
) {
  const rootDir = getWorkspaceFolder();
  try {
    const settled = await settleSentDraftsAtLaunch({
      apply: applyDraftOpsInMain,
      lookedOnce: () => records.lookedOnce(),
      settle: (drafts) =>
        settleSentDrafts({
          chatsDir: localRecordsLayout(workspaceMachineDir()).chatsDir,
          deviceId,
          drafts,
          folderChatsDir: workspaceLayout(rootDir).chatsDir,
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

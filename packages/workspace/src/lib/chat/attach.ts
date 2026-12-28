import { type WorkspaceActorRef } from "../../machines/workspace";
import { startAppEvents } from "../apps/events";
import { setWorkspaceActorRef } from "../workspace-actor-ref";
import { askActionsFor } from "./ask-actions";
import { startAskDriver } from "./drive-asks";
import { startChatListFile } from "./chat-list-file";
import { startChatSettle, startChatUnreadOnSettle } from "./chats";
import { startHandedFileOpens } from "./handed-file-open";
import { startJobWake } from "./job-wake";
import { startNextMessageSuggestions } from "./next-message";
import { startRatingCards } from "./rating-card";
import { startReplyChecks } from "./reply-check";
import { startChatRetitle } from "./retitle";
import { startSignInWake } from "./sign-in-wake";
import { startVideoJobs } from "./video-jobs";
import { startChatWake } from "./wake";
import { startWorkDirReap } from "./work-dir-reap";
import { startWorkSummaries } from "./work-summary";
import { startAwakeClock } from "../awake-clock";
import { getToolByType } from "../../tools/all";
import { getWorkspaceConfig } from "../workspace-config";

/**
 * Everything a chat needs from the process that owns the workspace
 * actor: a way for its `task` command to reach the machine, the subscribers
 * that wake it when a child finishes, a background process it left running
 * ends, the user acts on an app, or signs in to Instrument for an image it
 * asked for or connects a provider for a video, the one that follows the
 * videos AI providers are making for it, the one that takes another device's answers to this
 * computer's permission cards, the one
 * that names a chat again once its first exchange settles, the one that
 * marks a chat unread each time it settles, the one that adds the card
 * asking how a chat went, the one that writes the line a finished turn's work
 * folds into, the one that checks whether a settled chat's reply waits on
 * the person, the one that opens beside the chat a page, spreadsheet or
 * document its finished turn handed over, the one that writes the
 * chat's transcript into its folder as each turn ends, the one that
 * records the folder of each chat this computer has no name for, the one that
 * removes a work folder a chat at rest left empty, and the one that writes
 * this device's chat list into the workspace for a phone to open it from.
 * Called once per actor by whoever creates one, rather than by the machine
 * itself, so a test that builds a machine does not also start a subscriber
 * it never stops.
 */
export function attachChats(workspaceRef: WorkspaceActorRef): void {
  setWorkspaceActorRef(workspaceRef);
  startAwakeClock();
  // Each tool's own wait, read here since the tools reach back into the
  // wake through the `task` command. The part's input is typed as every
  // tool's at once, as the tool-call machine reads it.
  startChatWake(workspaceRef, {
    askActions: askActionsFor(workspaceRef),
    callWaitMs: (part, chatId) =>
      getToolByType(part.type).timeoutMs({
        chatId,
        input: part.input as never,
      }),
  });
  startJobWake(workspaceRef);
  startAppEvents(workspaceRef);
  startSignInWake(workspaceRef);
  startVideoJobs().catch(getWorkspaceConfig().captureException);
  startAskDriver(workspaceRef);
  startChatSettle();
  startChatRetitle();
  startNextMessageSuggestions();
  startRatingCards();
  startWorkSummaries();
  startReplyChecks();
  startHandedFileOpens();
  startChatUnreadOnSettle();
  startWorkDirReap(workspaceRef);
  startChatListFile();
}

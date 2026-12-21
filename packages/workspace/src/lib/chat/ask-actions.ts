import { type WorkspaceActorRef } from "../../machines/workspace";
import { startAskedTask } from "../capabilities/task/fork";
import { getWorkspaceConfig } from "../workspace-config";
import { isWorking } from "./activity";
import { closeAsksOf } from "./asks";
import { sessionRole } from "./children";
import { openAsksOf } from "./open-asks";
import { stopChat } from "./stop-chat";
import { type AskActions } from "./tasks-elsewhere";
import {
  defaultModelHere,
  modelForListed,
  runTurnForMessage,
} from "./turns-elsewhere";
import { noteTaskStoppedOnCard } from "./wake";
import { saveFailedTurn } from "./wake-queue";

/**
 * What this computer does for an ask another of the person's devices made
 * of it, once it has answered it taken.
 */
export function askActionsFor(workspaceRef: WorkspaceActorRef): AskActions {
  return {
    startTask: startAskedTask,
    failTurn: (chatId, sessionId) =>
      saveFailedTurn(
        chatId,
        sessionId,
        new Error(
          "The model this message asked for isn’t on the computer it was sent to.",
        ),
      ),
    runTurn: (chatId, message, model, { ask, choice, notes }) =>
      runTurnForMessage({
        chatId,
        choice,
        message,
        model,
        notes,
        turnAsk: ask,
        workspaceRef,
      }),
    stop: async (chatId, sessionId, by) => {
      // The chat's own turn, stopped as its Stop button here stops it.
      if (sessionRole(chatId, sessionId) !== "task") {
        await stopChat(chatId, {
          captureException: getWorkspaceConfig().captureException,
          sessionId,
          workspaceRef,
        });
        return;
      }
      // The computer that asked tells the chat of the stop, from the log.
      if (isWorking(chatId, sessionId)) {
        workspaceRef.send({
          type: "stopSessions",
          value: {
            id: chatId,
            notice: { by, wakesChat: false },
            ...(by === "agent" ? { reason: "chat" } : {}),
            sessionId,
          },
        });
        return;
      }
      // A turn that ended on a card: off its cards, and marked stopped.
      await closeAsksOf(chatId, sessionId);
      await noteTaskStoppedOnCard(
        chatId,
        sessionId,
        workspaceRef,
        by === "person" ? "person" : "agent",
      );
    },
    stoppable: async (chatId, sessionId) =>
      isWorking(chatId, sessionId) ||
      (await openAsksOf(chatId, sessionId)).length > 0,
    turnModel: async (listed) =>
      listed ? await modelForListed(listed) : await defaultModelHere(),
  };
}

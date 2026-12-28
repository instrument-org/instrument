import { type WorkspaceServices } from "../workspace-services";
import { startAskedTask } from "../capabilities/task/fork";
import { type ChatId } from "../../schemas/chat-id";
import { sessionOfChat } from "../record-folders";
import { workspacePlaces } from "../workspace-places";
import { report } from "../reporter";
import { isWorking } from "./activity";
import { closeAsksOf } from "./asks";
import { listChildTasks, sessionRole } from "./children";
import { openAsksOf } from "./open-asks";
import { stopChat } from "./stop-chat";
import { type AskActions, taskAsks } from "./tasks-elsewhere";
import {
  defaultModelHere,
  modelForListed,
  runTurnForMessage,
} from "./turns-elsewhere";
import { noteTaskStoppedOnCard } from "./wake";
import { saveFailedTurn } from "./wake-queue";

/**
 * Ends the chat's own turn on this computer and the tasks it started here,
 * wherever they run, as its message moves to another computer. A task that
 * computer starts, or any other, is not this one's to stop.
 */
export async function stopTurnAndTasksHere(
  chatId: ChatId,
  services: WorkspaceServices,
): Promise<void> {
  const { deviceId } = workspacePlaces();
  const asks = await taskAsks(chatId);
  const asked = new Map(asks.map((ask) => [ask.id, ask]));
  const tasks = [
    ...(await listChildTasks(chatId))
      .map(({ id }) => id)
      .filter(
        (id) => isWorking(services.workspace, chatId, id) && !asked.has(id),
      ),
    ...asks.filter(({ from }) => from === deviceId).map(({ id }) => id),
  ];
  for (const sessionId of [sessionOfChat(chatId), ...tasks]) {
    if (sessionId) {
      await stopChat(chatId, {
        captureException: report,
        onlyHere: true,
        services,
        sessionId,
      });
    }
  }
}

/**
 * What this computer does for an ask another of the person's devices made
 * of it, once it has answered it taken.
 */
export function askActionsFor(services: WorkspaceServices): AskActions {
  return {
    startTask: (chatId, chatSessionId, ask) =>
      startAskedTask(chatId, chatSessionId, ask, services),
    failTurn: (chatId, sessionId, { ask, message }) =>
      saveFailedTurn(
        services.workspace,
        chatId,
        sessionId,
        new Error(
          "The model this message asked for isn’t on the computer it was sent to.",
        ),
        { after: message, ask },
      ),
    runTurn: (chatId, message, model, { ask, choice, notes }) =>
      runTurnForMessage({
        chatId,
        choice,
        message,
        model,
        notes,
        services,
        turnAsk: ask,
      }),
    stop: async (
      chatId,
      sessionId,
      by,
      { tasks = false } = { tasks: false },
    ) => {
      // The chat's own turn, stopped as its Stop button here stops it.
      if (sessionRole(chatId, sessionId) !== "task") {
        await (tasks
          ? stopTurnAndTasksHere(chatId, services)
          : stopChat(chatId, {
              captureException: report,
              onlyHere: true,
              services,
              sessionId,
            }));
        return;
      }
      // The computer that asked for the task tells the chat of the stop, from
      // the log; one started here is told of as a Stop here tells of it.
      if (isWorking(services.workspace, chatId, sessionId)) {
        services.workspace.stopSessions({
          id: chatId,
          notice: { by, wakesChat: by === "person" },
          ...(by === "agent" ? { reason: "chat" } : {}),
          sessionId,
        });
        return;
      }
      // A turn that ended on a card: off its cards, and marked stopped.
      await closeAsksOf(chatId, sessionId);
      await noteTaskStoppedOnCard(
        chatId,
        sessionId,
        services,
        by === "person" ? "person" : "agent",
      );
    },
    stoppable: async (chatId, sessionId) =>
      isWorking(services.workspace, chatId, sessionId) ||
      (await openAsksOf(chatId, sessionId)).length > 0,
    turnModel: async (listed) =>
      (listed && (await modelForListed(services.models, listed))) ??
      (await defaultModelHere(services.models)),
  };
}

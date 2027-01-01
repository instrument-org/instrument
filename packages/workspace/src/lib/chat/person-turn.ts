import { type ChatId } from "../../schemas/chat-id";
import { type StoreId } from "../../schemas/store-id";
import { ChatReads } from "../chat-reads";
import { opensTurn } from "../transcript/opens-turn";
import { isWorking } from "./activity";
import { type Workspace } from "../workspace";

/**
 * Whether a session is at work on what the person last sent it: a turn of
 * theirs is running, and nothing has woken the session since, words another
 * agent wrote it or started it with included. A wake that
 * reaches a turn while it runs counts as one too, so what asks this answers
 * no when it can't tell whose the turn is.
 */
export async function isPersonsTurn(
  workspace: Workspace,
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<boolean> {
  if (!isWorking(workspace, chatId, sessionId)) {
    return false;
  }
  const history = await ChatReads.history({ chatId, sessionId });
  const last = history.isOk()
    ? history.value.messages.findLast((message) => message.role === "user")
    : undefined;
  return (
    last !== undefined &&
    opensTurn(last) &&
    !last.parts.some(
      (part) =>
        part.type === "data-fromChat" || part.type === "data-startedFromChat",
    )
  );
}

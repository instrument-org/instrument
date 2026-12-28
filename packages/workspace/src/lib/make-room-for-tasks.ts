import { type AIGatewayModel } from "@instrument-org/ai-gateway";

import { type ChatId } from "../schemas/chat-id";
import { SessionMessage } from "../schemas/session/message";
import { type StoreId } from "../schemas/store-id";
import { TOOLS_FOR_MODEL_OUTPUT } from "../tools/all";
import { ChatReads } from "./chat-reads";
import { readModelWindow } from "./model-window";
import { clearForTasks } from "./tool-result-clearing";
import { getWorkspaceConfig } from "./workspace-config";

/**
 * Whether a chat near its limit had old tool results cleared, so the task
 * the call `callPartId` asks for waits for the chat's next step
 * (`clearForTasks`). False, and the task starts, when the call is not in the
 * chat's newest reply (a script still running from an earlier one) and when
 * anything here fails: a task that starts from a full history works, only
 * less cheaply.
 */
export async function madeRoomForTasks({
  callPartId,
  chatId,
  model,
  sessionId,
}: {
  callPartId: StoreId.Part | undefined;
  chatId: ChatId;
  model: AIGatewayModel.Type;
  sessionId: StoreId.Session;
}): Promise<boolean> {
  try {
    const messages = await readModelWindow({
      chatId,
      model: model.canonicalId,
      sessionId,
    });
    const calling = messages?.at(-1);
    if (
      messages === undefined ||
      calling === undefined ||
      !calling.parts.some((part) => part.metadata.id === callPartId)
    ) {
      return false;
    }
    // With the files its calls returned, as the request sends them: a file
    // whose bytes are left in its blob is counted as a line of text.
    const withBytes = await ChatReads.withBytes({
      chatId,
      messages: messages.slice(0, -1),
    });
    if (withBytes.isErr()) {
      return false;
    }
    const before = withBytes.value;
    return await clearForTasks({
      before,
      calling,
      chatId,
      model,
      modelMessages: await SessionMessage.toModelMessages(
        before,
        TOOLS_FOR_MODEL_OUTPUT,
      ),
      sessionId,
    });
  } catch (error) {
    getWorkspaceConfig().captureException(error, {
      area: "make-room-for-tasks",
      chatId,
    });
    return false;
  }
}

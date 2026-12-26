import { type AIGatewayModel } from "@instrument-org/ai-gateway";

import { type SessionMessagePart } from "../schemas/session/message-part";
import { type StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";
import { getToolByType } from "../tools/all";
import { NeedsItsTurn } from "./capabilities/define";
import { ChatWrites } from "./chat-writes";
import { getCurrentDate } from "./get-current-date";
import { isStorageFullError } from "./is-storage-full-error";
import { streamTool } from "./stream-tool";
import { reportUnseenError } from "./reporter";
import { type WorkspaceServices } from "./workspace-services";

/**
 * Runs a call and records what came of it. Throws `NeedsItsTurn`, with nothing
 * recorded, for one started early that has to wait for its turn after all.
 */
export async function runToolCall({
  model,
  part,
  services,
  sessionId,
  signal,
  startedEarly,
  chatId,
}: {
  model: AIGatewayModel.Type;
  part: SessionMessagePart.ToolPartInputAvailable;
  services: WorkspaceServices;
  sessionId: StoreId.Session;
  signal: AbortSignal;
  startedEarly: boolean;
  chatId: ChatId;
}) {
  const tool = getToolByType(part.type);

  try {
    // Marks the call as executing rather than waiting its turn. Written before
    // anything else so the transcript can show which of a batch of calls is the
    // one actually running.
    await ChatWrites.updatePart(
      {
        chatId,
        messageId: part.metadata.messageId,
        partId: part.metadata.id,
        sessionId,
      },
      (current) =>
        ({
          ...current,
          metadata: { ...current.metadata, startedAt: getCurrentDate() },
        }) as SessionMessagePart.Type,
    );
    // Stopped while that waited for room on a full disk.
    signal.throwIfAborted();

    for await (const { output, type } of streamTool({
      execute: tool.execute,
      options: {
        input: part.input as never,
        messageId: part.metadata.messageId,
        model,
        partId: part.metadata.id,
        sessionId,
        signal,
        startedEarly,
        chatId,
      },
      services,
    })) {
      if (signal.aborted) {
        return;
      }

      const ids = {
        chatId,
        messageId: part.metadata.messageId,
        partId: part.metadata.id,
        sessionId,
      };

      if (type === "preliminary") {
        if (output.isOk()) {
          await ChatWrites.updatePart(
            ids,
            (current) =>
              ({
                ...current,
                metadata: { ...current.metadata, endedAt: getCurrentDate() },
                output: output.value as never,
                preliminary: true,
                state: "output-available",
              }) as SessionMessagePart.Type,
          );
        }
      } else {
        const saved = await (output.isOk()
          ? ChatWrites.updatePart(
              ids,
              (current) =>
                ({
                  ...current,
                  metadata: {
                    ...current.metadata,
                    endedAt: getCurrentDate(),
                  },
                  output: output.value as never,
                  preliminary: false,
                  state: "output-available",
                }) as SessionMessagePart.Type,
            )
          : ChatWrites.updatePart(
              ids,
              (current) =>
                ({
                  ...current,
                  errorText: output.error.message,
                  metadata: {
                    ...current.metadata,
                    endedAt: getCurrentDate(),
                  },
                  state: "output-error",
                }) as SessionMessagePart.Type,
            ));
        if (saved.isErr()) {
          reportUnsavedResult(saved.error, part.type);
        }
      }
    }
  } catch (error) {
    if (signal.aborted) {
      return;
    }
    if (error instanceof NeedsItsTurn) {
      throw error;
    }
    const saved = await ChatWrites.updatePart(
      {
        chatId,
        messageId: part.metadata.messageId,
        partId: part.metadata.id,
        sessionId,
      },
      (current) =>
        ({
          ...current,
          errorText: `Something went wrong while running '${part.type}': ${error instanceof Error ? error.message : "An unexpected error occurred"}`,
          metadata: {
            ...current.metadata,
            endedAt: getCurrentDate(),
          },
          state: "output-error",
        }) as SessionMessagePart.Type,
    );
    if (saved.isErr()) {
      reportUnsavedResult(saved.error, part.type);
    }
  }
}

/**
 * Reports a call that ran and whose result was not saved, so the agent may
 * run it again. A full disk is the person's to see to, and is said elsewhere.
 */
function reportUnsavedResult(
  cause: Error,
  type: SessionMessagePart.ToolPart["type"],
) {
  if (isStorageFullError(cause)) {
    return;
  }
  reportUnseenError(
    new Error("The result of a tool call was not saved", { cause }),
    { context: { area: "workspace", toolName: type } },
  );
}

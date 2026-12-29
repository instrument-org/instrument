// What a message the agent has yet to read offers, through the real transcript.
import { buildFrames } from "@/client/routes/debug/-transcript/frames";
import { prose, user } from "@/client/routes/debug/-transcript/script";
import { renderWithProviders } from "@/tests/render";
import { transcriptRecords } from "@/tests/transcript-records";
import {
  ChatIdSchema,
  StoreId,
  type TranscriptMessage,
  transcriptMessage,
} from "@instrument-org/workspace/client";
import { fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import {
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "../ui/message-scroller";
import { Transcript } from "./transcript";
import { TranscriptRecordsContext } from "./transcript-data";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({}, {}),
}));

/** A chat at work with one message queued: `parts` of it, given its ids. */
function renderQueued(
  partOf: (
    metadata: TranscriptMessage["parts"][number]["metadata"],
  ) => TranscriptMessage["parts"][number],
) {
  // The turn at work: its reply has begun and not ended.
  const frame = buildFrames(
    [user("Plan the garden."), prose("Looking at the beds first.")],
    Date.now() - 60_000,
  ).findLast((each) => each.isAgentRunning && each.messages.length > 1);
  const working = (frame?.messages ?? []).flatMap(
    (message) => transcriptMessage(message) ?? [],
  );
  const sessionId = working[0]?.metadata.sessionId;
  if (!sessionId) {
    throw new Error("no session");
  }
  const createdAt = new Date();
  const id = StoreId.newMessageId();
  const queued: TranscriptMessage = {
    id,
    metadata: { createdAt, fromDraft: "draft-1", sessionId },
    parts: [
      partOf({ createdAt, id: StoreId.newPartId(), messageId: id, sessionId }),
    ],
    role: "user",
  };
  const onSendQueued = vi.fn();
  const onUndoSend = vi.fn();
  renderWithProviders(
    <TranscriptRecordsContext value={transcriptRecords({})}>
      <MessageScrollerProvider>
        <MessageScroller>
          <MessageScrollerViewport>
            <MessageScrollerContent>
              <Transcript
                chatId={ChatIdSchema.parse("garden-chat")}
                isRunning
                messages={[...working, queued]}
                onRetry={() => undefined}
                onSendQueued={onSendQueued}
                onUndoSend={onUndoSend}
                sessionId={sessionId}
              />
            </MessageScrollerContent>
          </MessageScrollerViewport>
        </MessageScroller>
      </MessageScrollerProvider>
    </TranscriptRecordsContext>,
  );
  return { id, onSendQueued, onUndoSend };
}

it.each([
  {
    of: "words",
    partOf: (metadata) => ({ metadata, text: "Add tomatoes.", type: "text" }),
  },
  {
    of: "only a folder",
    partOf: (metadata) => ({
      data: { files: [], folders: [{ path: "/Users/mac-user/Garden" }] },
      metadata,
      type: "data-attachments",
    }),
  },
] satisfies { of: string; partOf: Parameters<typeof renderQueued>[0] }[])(
  "offers Undo send and Stop and send on a queued message of $of",
  ({ partOf }) => {
    const { id, onSendQueued, onUndoSend } = renderQueued(partOf);
    fireEvent.click(screen.getByRole("button", { name: "Undo send" }));
    expect(onUndoSend).toHaveBeenCalledExactlyOnceWith(id);
    fireEvent.click(screen.getByRole("button", { name: "Stop and send" }));
    expect(onSendQueued).toHaveBeenCalledExactlyOnceWith(id);
    // The sent message above it alone can be copied.
    expect(
      screen.getAllByRole("button", { name: "Copy message" }),
    ).toHaveLength(1);
  },
);

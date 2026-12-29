// Undo send on a message the agent has yet to read, through the real
// transcript.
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

it("takes back a queued message that is only a folder", () => {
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
      {
        data: {
          files: [],
          folders: [{ path: "/Users/mac-user/Garden" }],
        },
        metadata: {
          createdAt,
          id: StoreId.newPartId(),
          messageId: id,
          sessionId,
        },
        type: "data-attachments",
      },
    ],
    role: "user",
  };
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
                onUndoSend={onUndoSend}
                sessionId={sessionId}
              />
            </MessageScrollerContent>
          </MessageScrollerViewport>
        </MessageScroller>
      </MessageScrollerProvider>
    </TranscriptRecordsContext>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Undo send" }));
  expect(onUndoSend).toHaveBeenCalledExactlyOnceWith(id);
});

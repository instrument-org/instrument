// A message sent is drawn from the press under an id of its own, and its
// stored copy comes back under another.
import { pendingPrompt } from "@/client/components/task/pending-prompts";
import { renderWithProviders } from "@/tests/render";
import { transcriptRecords } from "@/tests/transcript-records";
import {
  ChatIdSchema,
  StoreId,
  type TranscriptMessage,
} from "@instrument-org/workspace/client";
import { screen } from "@testing-library/react";
import { expect, it } from "vitest";

import {
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "../ui/message-scroller";
import { Transcript } from "./transcript";
import { TranscriptRecordsContext } from "./transcript-data";

const sessionId = StoreId.newSessionId();

function sent(): TranscriptMessage {
  const entry = pendingPrompt({
    messages: [],
    prompt: "Order the boxes",
    sessionId,
  });
  if (!entry) {
    throw new Error("no message");
  }
  return entry.message;
}

const transcript = (
  message: TranscriptMessage,
  turnKeys?: ReadonlyMap<string, string>,
) => (
  <TranscriptRecordsContext
    value={transcriptRecords({ commands: [], tasks: [] })}
  >
    <MessageScrollerProvider>
      <MessageScroller>
        <MessageScrollerViewport>
          <MessageScrollerContent>
            <Transcript
              chatId={ChatIdSchema.parse("boxes-chat")}
              isRunning={false}
              messages={[message]}
              onRetry={() => undefined}
              sessionId={sessionId}
              turnKeys={turnKeys}
            />
          </MessageScrollerContent>
        </MessageScrollerViewport>
      </MessageScroller>
    </MessageScrollerProvider>
  </TranscriptRecordsContext>
);

it("keeps a sent message's element as its stored copy takes its place", () => {
  const pending = sent();
  const stored = sent();
  const { rerender } = renderWithProviders(transcript(pending));
  const words = screen.getByText("Order the boxes");
  rerender(transcript(stored, new Map([[stored.id, pending.id]])));
  expect(screen.getByText("Order the boxes")).toBe(words);
});

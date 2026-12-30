// Which messages offer Edit, through the real transcript.
import { renderWithProviders } from "@/tests/render";
import { transcriptRecords } from "@/tests/transcript-records";
import {
  ChatIdSchema,
  StoreId,
  transcriptMessage,
} from "@instrument-org/workspace/client";
import { screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import {
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "../ui/message-scroller";
import { MessageEditingContext } from "./message-editing";
import { Transcript } from "./transcript";
import { TranscriptRecordsContext } from "./transcript-data";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({}, {}),
}));

it.each([
  { by: "the person", offers: 1, openedByApp: false },
  { by: "the app", offers: 0, openedByApp: true },
])("offers $offers on a message $by wrote", ({ offers, openedByApp }) => {
  const createdAt = new Date();
  const sessionId = StoreId.newSessionId();
  const id = StoreId.newMessageId();
  const part = () => ({
    createdAt,
    id: StoreId.newPartId(),
    messageId: id,
    sessionId,
  });
  const message = transcriptMessage({
    id,
    metadata: { createdAt, sessionId },
    parts: [
      { metadata: part(), text: "Water the garden.", type: "text" },
      ...(openedByApp
        ? [{ data: {}, metadata: part(), type: "data-openedByApp" as const }]
        : []),
    ],
    role: "user",
  });
  if (!message) {
    throw new Error("no message");
  }
  renderWithProviders(
    <TranscriptRecordsContext value={transcriptRecords({})}>
      <MessageEditingContext
        value={{
          isSending: false,
          onCancel: vi.fn(),
          onEdit: vi.fn(),
          onModelChange: vi.fn(),
          onModelChoiceChange: vi.fn(),
          onSend: vi.fn(),
          onShowVersion: vi.fn(),
        }}
      >
        <MessageScrollerProvider>
          <MessageScroller>
            <MessageScrollerViewport>
              <MessageScrollerContent>
                <Transcript
                  chatId={ChatIdSchema.parse("garden-chat")}
                  isRunning={false}
                  messages={[message]}
                  onRetry={() => undefined}
                  sessionId={sessionId}
                />
              </MessageScrollerContent>
            </MessageScrollerViewport>
          </MessageScroller>
        </MessageScrollerProvider>
      </MessageEditingContext>
    </TranscriptRecordsContext>,
  );
  expect(screen.getByText("Water the garden.")).toBeTruthy();
  expect(screen.queryAllByRole("button", { name: /^Edit/ })).toHaveLength(
    offers,
  );
});

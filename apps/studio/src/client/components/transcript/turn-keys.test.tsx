// Things in a turn that stay the same element as what they stand for changes:
// a message sent, drawn from the press under an id of its own until its stored
// copy comes back under another, and the line saying what the agent is at.
import { pendingPrompt } from "@/client/components/task/pending-prompts";
import { renderWithProviders } from "@/tests/render";
import { transcriptRecords } from "@/tests/transcript-records";
import {
  ChatIdSchema,
  type SessionMessage,
  StoreId,
  type TranscriptMessage,
  transcriptMessage,
} from "@instrument-org/workspace/client";
import { screen } from "@testing-library/react";
import { expect, it, onTestFinished, vi } from "vitest";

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
  messages: TranscriptMessage[],
  {
    isRunning = false,
    turnKeys,
  }: { isRunning?: boolean; turnKeys?: ReadonlyMap<string, string> } = {},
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
              isRunning={isRunning}
              messages={messages}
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
  const { rerender } = renderWithProviders(transcript([pending]));
  const words = screen.getByText("Order the boxes");
  rerender(
    transcript([stored], { turnKeys: new Map([[stored.id, pending.id]]) }),
  );
  expect(screen.getByText("Order the boxes")).toBe(words);
});

it("names the Thinking line for the first call, on the clock it had", () => {
  // The line's clock reads whole seconds.
  vi.useFakeTimers({
    now: Date.parse("2026-12-01T12:00:00Z"),
    toFake: ["Date"],
  });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const messageId = StoreId.newMessageId();
  const partId = StoreId.newPartId();
  const createdAt = new Date(Date.now() - 65_000);
  const reply = (input?: Record<string, string>) => {
    const light = transcriptMessage({
      id: messageId,
      metadata: {
        createdAt,
        finishReason: "unknown",
        modelId: "m",
        providerId: "p",
        sessionId,
      },
      parts: input
        ? [
            {
              input,
              metadata: {
                createdAt: new Date(),
                id: partId,
                messageId,
                sessionId,
                startedAt: new Date(),
              },
              state: "input-streaming",
              toolCallId: "call",
              type: "tool-bash",
            },
          ]
        : [],
      role: "assistant",
    } as unknown as SessionMessage.WithParts);
    if (!light) {
      throw new Error("no message");
    }
    return light;
  };
  const asks = sent();
  const at = (input?: Record<string, string>) =>
    transcript(
      [
        { ...asks, metadata: { ...asks.metadata, createdAt } },
        reply(input),
      ] as TranscriptMessage[],
      { isRunning: true },
    );
  const { rerender } = renderWithProviders(at());
  const line = () => screen.getByRole("button", { name: /1m 5s/ });
  const thinking = line();
  expect(thinking.textContent).toMatch(/^Thinking/);
  rerender(at({ activity: "Counting" }));
  expect(line().textContent).toMatch(/^Thinking/);
  rerender(at({ activity: "Counting boxes", explanation: "Read" }));
  expect(line()).toBe(thinking);
  expect(thinking.textContent).toMatch(/^Counting boxes/);
});

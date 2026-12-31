// The line under a reply the app closed on, through the real transcript.
import { buildFrames } from "@/client/routes/debug/-transcript/frames";
import { fail, prose, user } from "@/client/routes/debug/-transcript/script";
import { renderWithProviders } from "@/tests/render";
import { transcriptRecords } from "@/tests/transcript-records";
import {
  ChatIdSchema,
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
import { TranscriptSurfaceContext } from "./surface";
import { Transcript } from "./transcript";
import { TranscriptRecordsContext } from "./transcript-data";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    { query: () => undefined },
  ),
}));

const noop = () => undefined;
const LINE = "Instrument closed before this reply finished.";

const messages = (
  buildFrames(
    [
      user("Count the egg trays."),
      prose("There are nine trays"),
      fail({
        appClosed: true,
        kind: "aborted",
        message: "Aborted",
        reason: "quit",
      }),
    ],
    Date.now() - 60_000,
  ).at(-1)?.messages ?? []
).flatMap((message) => transcriptMessage(message) ?? []);

function chat({ isCutOffInBar }: { isCutOffInBar: boolean }) {
  const sessionId = messages[0]?.metadata.sessionId;
  if (!sessionId) {
    throw new Error("no session");
  }
  return (
    <TranscriptSurfaceContext
      value={{
        onOpenFile: noop,
        onOpenTask: noop,
        onOpenUrl: noop,
        onStopCommand: noop,
        onStopTask: noop,
        PagePicture: () => null,
      }}
    >
      <TranscriptRecordsContext value={transcriptRecords({})}>
        <MessageScrollerProvider>
          <MessageScroller>
            <MessageScrollerViewport>
              <MessageScrollerContent>
                <Transcript
                  chatId={ChatIdSchema.parse("2026-12-25-egg-count")}
                  isCutOffInBar={isCutOffInBar}
                  isRunning={false}
                  messages={messages}
                  onRetry={noop}
                  onRunAgain={isCutOffInBar ? undefined : noop}
                  sessionId={sessionId}
                />
              </MessageScrollerContent>
            </MessageScrollerViewport>
          </MessageScroller>
        </MessageScrollerProvider>
      </TranscriptRecordsContext>
    </TranscriptSurfaceContext>
  );
}

it("leaves the line to the bar while the bar has it, and shows it with Continue after", async () => {
  const { rerender } = renderWithProviders(chat({ isCutOffInBar: true }));
  expect(await screen.findByText("There are nine trays")).toBeDefined();
  expect(screen.queryByText(LINE)).toBeNull();
  rerender(chat({ isCutOffInBar: false }));
  expect(screen.getByText(LINE)).toBeDefined();
  expect(screen.getByRole("button", { name: "Continue" })).toBeDefined();
});

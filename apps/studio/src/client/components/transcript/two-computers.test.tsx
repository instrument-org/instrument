// What a chat shows of the computers that answered it, through the real
// transcript.
import { buildFrames } from "@/client/routes/debug/-transcript/frames";
import {
  type Act,
  askedOf,
  prose,
  stop,
  user,
} from "@/client/routes/debug/-transcript/script";
import { renderWithProviders } from "@/tests/render";
import { transcriptRecords } from "@/tests/transcript-records";
import {
  ChatIdSchema,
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
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));
vi.mock("@/client/components/theme-provider", () => ({
  useTheme: () => ({ resolvedTheme: "light" }),
}));

const chatId = ChatIdSchema.parse("phone-plans");

const ASKED = user("Which plan is cheapest?");
const STUDIO_SAYS: Act[] = [askedOf("Studio Mac"), prose("The yearly one.")];
const HERE_SAYS: Act[] = [askedOf(), prose("Growth, by the year.")];

function chat(...acts: Act[]) {
  const frame = buildFrames([...acts, stop()], Date.now() - 60_000).at(-1);
  const messages = (frame?.messages ?? []).flatMap((message) => {
    const writtenOn = frame?.writtenOn?.get(message.id);
    return transcriptMessage(message, writtenOn && { writtenOn }) ?? [];
  });
  const sessionId = messages[0]?.metadata.sessionId;
  if (!sessionId) {
    throw new Error("no session");
  }
  return (
    <TranscriptRecordsContext value={transcriptRecords({})}>
      <MessageScrollerProvider>
        <MessageScroller>
          <MessageScrollerViewport>
            <MessageScrollerContent>
              <Transcript
                chatEnd={{ isWaiting: false }}
                chatId={chatId}
                isRunning={false}
                messages={messages}
                onRetry={() => undefined}
                sessionId={sessionId}
              />
            </MessageScrollerContent>
          </MessageScrollerViewport>
        </MessageScroller>
      </MessageScrollerProvider>
    </TranscriptRecordsContext>
  );
}
const page = () => document.body.textContent;

it("folds the other computer's reply to the same message under this one's", () => {
  renderWithProviders(chat(ASKED, ...STUDIO_SAYS, ...HERE_SAYS));
  expect(page()).toContain("Growth, by the year.");
  expect(page()).not.toContain("The yearly one.");
  fireEvent.click(
    screen.getByRole("button", { name: "Studio Mac also replied" }),
  );
  expect(page()).toContain("The yearly one.");
});

it("ends on the computer the last reply came from, until one here follows it", () => {
  const { rerender } = renderWithProviders(chat(ASKED, ...STUDIO_SAYS));
  expect(page()).toContain("Replied on Studio Mac");
  rerender(
    chat(ASKED, ...STUDIO_SAYS, stop(), user("And abroad?"), ...HERE_SAYS),
  );
  expect(page()).not.toContain("Replied on");
  // The line over the message, where the computer changes.
  expect(page()).toMatch(
    /The yearly one\..*Continued on this (Mac|PC|computer).*And abroad\?/,
  );
});

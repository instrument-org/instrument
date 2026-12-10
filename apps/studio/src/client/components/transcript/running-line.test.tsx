// The chat's end through the real transcript: one line for what still runs
// once the chat's own turn has ended, and the last reply's footer waiting for
// the chat's tasks.
import { buildFrames } from "@/client/routes/debug/-transcript/frames";
import { prose, user } from "@/client/routes/debug/-transcript/script";
import { renderWithProviders } from "@/tests/render";
import { transcriptRecords } from "@/tests/transcript-records";
import {
  type ChildTask,
  ChatIdSchema,
  StoreId,
  type TranscriptMessage,
  transcriptMessage,
} from "@instrument-org/workspace/client";
import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "../ui/message-scroller";
import { type CommandFacts, type TranscriptSurface } from "./surface";
import { TranscriptSurfaceContext } from "./surface";
import { Transcript } from "./transcript";
import { TranscriptRecordsContext } from "./transcript-data";

const noop = () => undefined;

const SURFACE: TranscriptSurface = {
  onOpenFile: noop,
  onOpenTask: noop,
  onOpenUrl: noop,
  onStopCommand: noop,
  onStopTask: noop,
  PagePicture: () => null,
};

const chatId = ChatIdSchema.parse("pricing-chat");

const frame = buildFrames(
  [
    user("Compare our pricing with Intercom's"),
    prose("Two tasks are reading the pricing pages now."),
  ],
  Date.now() - 60_000,
).at(-1);
const messages = (frame?.messages ?? []).flatMap(
  (message): TranscriptMessage[] => {
    const light = transcriptMessage(message);
    return light ? [light] : [];
  },
);
const sessionId = frame?.messages[0]?.metadata.sessionId;

const task = (working: boolean): ChildTask => ({
  chatId,
  createdAt: new Date(Date.now() - 30_000),
  handle: "t1",
  id: StoreId.newSessionId(),
  slices: [],
  status: working
    ? { kind: "running", line: "Reading intercom.com/pricing" }
    : { kind: "done", line: "Intercom raised Essential to $45" },
  ...(working && { step: "Reading intercom.com/pricing" }),
  stoppable: working,
  title: "Check Intercom's plans",
  updatedAt: new Date(),
  working,
});

const command: CommandFacts = {
  command: "./save-pdfs.sh",
  explanation: "Saving pricing pages as PDFs",
  id: "bg_1",
  sessionId: StoreId.newSessionId(),
  startedAt: new Date(Date.now() - 20_000),
};

function renderEnd({
  commands = [],
  isWaiting = false,
  tasks = [],
}: {
  commands?: CommandFacts[];
  isWaiting?: boolean;
  tasks?: ChildTask[];
}) {
  if (!sessionId) {
    throw new Error("no session");
  }
  renderWithProviders(
    <TranscriptSurfaceContext value={SURFACE}>
      <TranscriptRecordsContext value={transcriptRecords({ commands, tasks })}>
        <MessageScrollerProvider>
          <MessageScroller>
            <MessageScrollerViewport>
              <MessageScrollerContent>
                <Transcript
                  chatEnd={{ isWaiting }}
                  chatId={chatId}
                  isRunning={false}
                  messages={messages}
                  onRetry={noop}
                  sessionId={sessionId}
                />
              </MessageScrollerContent>
            </MessageScrollerViewport>
          </MessageScroller>
        </MessageScrollerProvider>
      </TranscriptRecordsContext>
    </TranscriptSurfaceContext>,
  );
}

// The person's message has a copy button of its own; the footer adds the reply's.
const hasFooter = () =>
  document.querySelectorAll("[data-copy-message]").length === 2;

describe("the chat's end", () => {
  it("holds the footer and shows one line while a task runs", () => {
    renderEnd({ commands: [command], tasks: [task(true)] });
    // A working line's words are each an element of their own.
    expect(
      screen.getByText(
        (_, element) =>
          element?.textContent === "a task and a command running" &&
          ![...element.children].some(
            (child) => child.textContent === element.textContent,
          ),
      ),
    ).toBeTruthy();
    expect(hasFooter()).toBe(false);
  });

  it("shows the footer once the tasks are done, with the line for a command still going", () => {
    renderEnd({ commands: [command], tasks: [task(false)] });
    expect(screen.getByText("1 command running")).toBeTruthy();
    expect(hasFooter()).toBe(true);
  });

  it("leaves nothing under a card that waits", () => {
    renderEnd({ isWaiting: true, tasks: [task(true)] });
    expect(screen.queryByText("1 task running")).toBeNull();
  });
});

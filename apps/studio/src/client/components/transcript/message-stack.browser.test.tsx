// How far apart the person's messages stand, through the real transcript.
// Measured, since jsdom has no layout.
import { buildFrames } from "@/client/routes/debug/-transcript/frames";
import { prose, stop, user } from "@/client/routes/debug/-transcript/script";
import { renderInBrowser } from "@/tests/render-browser";
import { transcriptRecords } from "@/tests/transcript-records";
import {
  ChatIdSchema,
  transcriptMessage,
} from "@instrument-org/workspace/client";
import { expect, it } from "vitest";

import "../../styles/globals.css";
import {
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "../ui/message-scroller";
import { Transcript } from "./transcript";
import { TranscriptRecordsContext } from "./transcript-data";

const noop = () => undefined;

it("stacks messages with nothing between them, and no others", async () => {
  const messages = (
    buildFrames(
      [
        user("Plan the garden."),
        prose("Two beds, then."),
        user("Add tomatoes."),
        user("And a path."),
        prose("Both added."),
        stop(),
      ],
      Date.now() - 60_000,
    ).at(-1)?.messages ?? []
  ).flatMap((message) => transcriptMessage(message) ?? []);
  const sessionId = messages[0]?.metadata.sessionId;
  if (!sessionId) {
    throw new Error("no session");
  }
  const screen = await renderInBrowser(
    <TranscriptRecordsContext value={transcriptRecords({})}>
      <MessageScrollerProvider>
        <MessageScroller style={{ height: 600, width: 640 }}>
          <MessageScrollerViewport>
            <MessageScrollerContent>
              <Transcript
                chatId={ChatIdSchema.parse("garden-chat")}
                isRunning={false}
                messages={messages}
                onRetry={noop}
                sessionId={sessionId}
              />
            </MessageScrollerContent>
          </MessageScrollerViewport>
        </MessageScroller>
      </MessageScrollerProvider>
    </TranscriptRecordsContext>,
  );
  await expect.element(screen.getByText("Both added.")).toBeVisible();
  const bubble = (text: string) => {
    const element = [
      ...document.querySelectorAll('[data-slot="user-message-content"]'),
    ]
      .find((each) => each.textContent === text)
      ?.closest(".rounded-2xl");
    if (!element) {
      throw new Error(`no bubble ${text}`);
    }
    return {
      box: element.getBoundingClientRect(),
      corner: getComputedStyle(element).borderBottomRightRadius,
    };
  };
  const [first, upper, lower] = [
    bubble("Plan the garden."),
    bubble("Add tomatoes."),
    bubble("And a path."),
  ];
  expect(Math.round(lower.box.top - upper.box.bottom)).toBe(4);
  expect(upper.corner).not.toBe(lower.corner);
  expect(first.corner).toBe(lower.corner);
  const reply = screen.getByText("Two beds, then.").element();
  expect(
    Math.round(upper.box.top - reply.getBoundingClientRect().bottom),
  ).toBeGreaterThanOrEqual(36);
});

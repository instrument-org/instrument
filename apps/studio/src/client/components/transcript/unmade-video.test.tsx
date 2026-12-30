// The card for a video nothing connected could make, through the real transcript.
import { buildFrames } from "@/client/routes/debug/-transcript/frames";
import { prose, user } from "@/client/routes/debug/-transcript/script";
import { videoUnavailable } from "@/client/routes/debug/-transcript/tools";
import { renderWithProviders } from "@/tests/render";
import { transcriptRecords } from "@/tests/transcript-records";
import {
  ChatIdSchema,
  transcriptMessage,
} from "@instrument-org/workspace/client";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import {
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "../ui/message-scroller";
import { type WindowContextValue } from "../window/context";
import { PlanSignInsWindow } from "../window/plan-sign-in";
import { Transcript } from "./transcript";
import { TranscriptRecordsContext } from "./transcript-data";

const { connections, signIn } = vi.hoisted(() => ({
  connections: [] as object[],
  signIn: vi.fn(() => new Promise(() => undefined)),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {
      workspace: { grokAccount: { signIn: { call: signIn } } },
      planSignIn: {
        live: { page: { call: () => new Promise(() => undefined) } },
      },
    },
    {
      query: (route) => {
        switch (route) {
          case "workspace.videoModels.live.list": {
            return { connections, errors: [], models: [] };
          }
          case "workspace.grokAccount.live.status": {
            return { accounts: [] };
          }
          default: {
            return undefined;
          }
        }
      },
    },
  ),
}));

const chatId = ChatIdSchema.parse("clip-chat");

/** The chat after a video nothing could make; answers its session. */
function renderChat() {
  const messages = (
    buildFrames(
      [
        user("Make a clip of the maples."),
        videoUnavailable({
          explanation: "Filming the maples",
          filePath: "maples",
          prompt: "Maples at sunrise",
        }),
        prose("I need a video model to make this."),
      ],
      Date.now() - 60_000,
    ).at(-1)?.messages ?? []
  ).flatMap((message) => transcriptMessage(message) ?? []);
  const sessionId = messages[0]?.metadata.sessionId;
  if (!sessionId) {
    throw new Error("no session");
  }
  renderWithProviders(
    <PlanSignInsWindow
      value={
        {
          ask: vi.fn(),
          browser: null,
          openPage: vi.fn(),
          openPath: vi.fn(),
          openScreen: vi.fn(),
          showTab: vi.fn(() => true),
        } satisfies WindowContextValue
      }
    >
      <TranscriptRecordsContext value={transcriptRecords()}>
        <MessageScrollerProvider>
          <MessageScroller>
            <MessageScrollerViewport>
              <MessageScrollerContent>
                <Transcript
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
    </PlanSignInsWindow>,
  );
  return sessionId;
}

beforeEach(() => {
  connections.length = 0;
  signIn.mockClear();
});

it("signs in to Grok for the session that asked for the video", async () => {
  const sessionId = renderChat();
  fireEvent.click(await screen.findByRole("button", { name: "Sign in" }));
  await waitFor(() => {
    expect(signIn).toHaveBeenCalledWith(
      expect.objectContaining({ forVideo: { chatId, sessionId } }),
      expect.anything(),
    );
  });
});

it("asks for nothing once a provider that makes videos is connected", async () => {
  connections.push({ displayName: "Orchard", id: "or", type: "openrouter" });
  renderChat();
  expect(await screen.findByText("Orchard is connected")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
});

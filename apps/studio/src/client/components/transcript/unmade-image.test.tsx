// The card for an image nothing connected could make, or that the account was
// refused, through the real transcript.
import { buildFrames } from "@/client/routes/debug/-transcript/frames";
import { prose, user } from "@/client/routes/debug/-transcript/script";
import {
  imageRefused,
  imageUnavailable,
} from "@/client/routes/debug/-transcript/tools";
import { rpcClient } from "@/client/rpc/client";
import { renderWithProviders } from "@/tests/render";
import { transcriptRecords } from "@/tests/transcript-records";
import {
  ChatIdSchema,
  transcriptMessage,
} from "@instrument-org/workspace/client";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "../ui/message-scroller";
import { TranscriptSurfaceContext } from "./surface";
import { Transcript } from "./transcript";
import { TranscriptRecordsContext } from "./transcript-data";

const { platform, signInSocial } = vi.hoisted(() => ({
  platform: {
    dismissals: {} as Record<string, unknown>,
    images: {} as object,
    signedIn: false,
  },
  signInSocial: vi.fn(() => new Promise(() => undefined)),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    { auth: { signInSocial: { call: signInSocial } } },
    {
      mutate: (route, input) => {
        if (route === "workspace.dismissals.set") {
          const { dismissals } = input as { dismissals: object };
          Object.assign(platform.dismissals, dismissals);
          return null;
        }
        return undefined;
      },
      query: (route) => {
        switch (route) {
          case "auth.live.hasToken": {
            return platform.signedIn;
          }
          case "billing.status": {
            return {
              account: { state: "plan-required", tier: "free" },
              features: { images: platform.images },
              windows: [],
            };
          }
          case "user.live.me": {
            return { email: "dana@example.com", id: "u1", name: "Dana Ortiz" };
          }
          case "workspace.dismissals.live.list": {
            return { ...platform.dismissals };
          }
          default: {
            return undefined;
          }
        }
      },
    },
  ),
}));

const noop = () => undefined;
const chatId = ChatIdSchema.parse("header-chat");
const REQUEST = {
  filePath: "./header",
  prompt: "A help desk team, flat illustration",
};
const RESETS_AT = new Date(Date.now() + 3 * 3_600_000).toISOString();

const asked = [
  user("Make a header image."),
  imageUnavailable(REQUEST),
  prose("Images need a free account."),
];
const refused = [
  user("Make a header image."),
  imageRefused({
    ...REQUEST,
    refusal: {
      code: "usage-limit-exceeded",
      next: { action: "start-trial", label: "Start free trial" },
      outcome: "limit-reached",
      resetsAt: RESETS_AT,
    },
  }),
  prose("Images are paused."),
];
const talk = [user("What else is on the page?"), prose("A pricing table.")];

/** The chat `script` comes to, with its card for the image. */
function renderChat(
  script: Parameters<typeof buildFrames>[0],
  props: { isAccountNoted?: boolean; onRunAgain?: () => void } = {},
) {
  const frame = buildFrames(script, Date.now() - 60_000).at(-1);
  const messages = (frame?.messages ?? []).flatMap(
    (message) => transcriptMessage(message) ?? [],
  );
  const sessionId = messages[0]?.metadata.sessionId;
  if (!sessionId) {
    throw new Error("no session");
  }
  const image = messages
    .flatMap((message) => message.parts)
    .find((part) => part.type === "tool-generate_image");
  const { queryClient } = renderWithProviders(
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
                  chatId={chatId}
                  isRunning={false}
                  messages={messages}
                  onRetry={noop}
                  sessionId={sessionId}
                  {...props}
                />
              </MessageScrollerContent>
            </MessageScrollerViewport>
          </MessageScroller>
        </MessageScrollerProvider>
      </TranscriptRecordsContext>
    </TranscriptSurfaceContext>,
  );
  return { partId: image?.metadata.id, queryClient, sessionId };
}

const button = (name: string) => screen.queryByRole("button", { name });

beforeEach(() => {
  platform.dismissals = {};
  platform.images = {
    available: false,
    code: "usage-limit-exceeded",
    next: { action: "start-trial", label: "Start free trial" },
    outcome: "limit-reached",
    resetsAt: RESETS_AT,
  };
  platform.signedIn = false;
  signInSocial.mockClear();
});

describe("an image that wants an account", () => {
  it("keeps its offer through later messages, and signs in for its own session", async () => {
    const { sessionId } = renderChat([...asked, ...talk]);
    fireEvent.click(
      await screen.findByRole("button", { name: "Continue with Google" }),
    );
    await waitFor(() => {
      expect(signInSocial).toHaveBeenCalledWith({
        forImage: { chatId, sessionId },
        place: "dialog",
        purpose: "images",
      });
    });
  });

  it("settles on Not now for this call alone, and can still be taken up", async () => {
    const { partId } = renderChat(asked);
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    await waitFor(() => {
      expect(Object.keys(platform.dismissals)).toEqual([
        `image-offer/${partId}`,
      ]);
    });
    expect(button("Not now")).toBeNull();
    expect(button("Continue with Google")).not.toBeNull();
  });

  it("says who signed in", async () => {
    platform.signedIn = true;
    renderChat(asked);
    expect(
      await screen.findByText("Signed in as dana@example.com"),
    ).toBeDefined();
    expect(button("Continue with Google")).toBeNull();
  });
});

describe("an image the account was refused", () => {
  beforeEach(() => {
    platform.signedIn = true;
  });

  it("says when images come back, with the way past it", async () => {
    renderChat([...refused, ...talk]);
    expect(
      await screen.findByText(/^Image generation is paused until /),
    ).toBeDefined();
    expect(button("Start free trial")).not.toBeNull();
  });

  it("leaves the way past it to a note over the reply box that has one", async () => {
    renderChat(refused, { isAccountNoted: true });
    expect(
      await screen.findByText(/^Image generation is paused until /),
    ).toBeDefined();
    expect(button("Start free trial")).toBeNull();
  });

  it("goes on with the image once it can be made", async () => {
    platform.images = { available: true };
    const onRunAgain = vi.fn();
    renderChat(refused, { onRunAgain });
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    expect(onRunAgain).toHaveBeenCalledWith({ ifIdle: true });
  });

  it.each([
    ["once the chat has moved on", [...refused, ...talk], vi.fn()],
    ["where the chat gives no way to run again", refused, undefined],
  ])("offers nothing to go on with %s", async (_case, script, onRunAgain) => {
    platform.images = { available: true };
    const { queryClient } = renderChat(script, { onRunAgain });
    // What the card reads before it draws: the account, and Not now.
    await waitFor(() => {
      for (const key of [
        rpcClient.billing.status.queryKey(),
        rpcClient.workspace.dismissals.live.list.experimental_liveKey(),
      ]) {
        expect(queryClient.getQueryData(key)).toBeDefined();
      }
    });
    expect(button("Continue")).toBeNull();
  });
});

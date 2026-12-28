import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { renderWithProviders } from "@/tests/render";
import {
  ChatIdSchema,
  StoreId,
  type TranscriptMessage,
} from "@instrument-org/workspace/client";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { NotificationsOffer } from "./notifications-offer";
import { PromptInput } from "./prompt-input";
import { ReplyNote } from "./reply-note";
import { InfoIcon } from "@phosphor-icons/react/Info";

type Status = RPCOutput["mac"]["notifications"]["status"]["status"];

const app = vi.hoisted(() => ({
  asks: [] as unknown[],
  dismissals: {} as Record<string, unknown>,
  mode: "unfocused",
  openedSettings: 0,
  /** What macOS's prompt leaves the status at. */
  promptAnswer: "allowed",
  /** Settles once macOS's prompt is answered; undefined answers at once. */
  promptUp: undefined as Promise<void> | undefined,
  requests: 0,
  status: undefined as string | undefined,
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      mutate: (route, input) => {
        switch (route) {
          case "mac.notifications.request": {
            app.requests += 1;
            const answer = () => {
              app.status = app.promptAnswer;
              return { granted: app.promptAnswer === "allowed" };
            };
            return app.promptUp === undefined
              ? answer()
              : app.promptUp.then(answer);
          }
          case "preferences.openNotificationSettings": {
            app.openedSettings += 1;
            return { opened: true };
          }
          case "workspace.dismissals.set": {
            Object.assign(
              app.dismissals,
              (input as { dismissals: object }).dismissals,
            );
            return {};
          }
          default: {
            return undefined;
          }
        }
      },
      query: (route) => {
        switch (route) {
          case "mac.notifications.status": {
            return app.status === undefined
              ? undefined
              : { status: app.status };
          }
          case "preferences.live.get": {
            return { agentCompletionNotifications: app.mode };
          }
          case "workspace.chats.live.asks": {
            return app.asks;
          }
          case "workspace.dismissals.live.list": {
            return { ...app.dismissals };
          }
          default: {
            return undefined;
          }
        }
      },
    },
  ),
}));

const CHAT = ChatIdSchema.parse("2026-06-15-chat");
const SESSION = StoreId.newSessionId();
const NOW = new Date(2026, 5, 15, 12, 0);
const WORDS = "Get a notification when this is done?";

function said(
  role: "assistant" | "user",
  secondsAgo: number,
): TranscriptMessage {
  const createdAt = new Date(Date.now() - secondsAgo * 1000);
  const id = StoreId.newMessageId();
  const message = {
    id,
    metadata: {
      createdAt,
      sessionId: SESSION,
      ...(role === "assistant" && { finishedAt: createdAt }),
    },
    parts: [
      {
        metadata: {
          createdAt,
          id: StoreId.newPartId(),
          messageId: id,
          sessionId: SESSION,
        },
        text: "Plan a weekend away",
        type: "text" as const,
      },
    ],
  };
  return role === "user"
    ? { ...message, role }
    : {
        ...message,
        metadata: {
          ...message.metadata,
          finishReason: "stop",
          modelId: "model",
          providerId: "provider",
        },
        role,
      };
}

const sent = (secondsAgo: number) => said("user", secondsAgo);

const pass = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

function offer(props: Partial<Parameters<typeof NotificationsOffer>[0]> = {}) {
  return (
    <NotificationsOffer
      chatId={CHAT}
      isAgentRunning
      isQuestionUp={false}
      messages={messages}
      replyId={undefined}
      {...props}
    />
  );
}

let messages: TranscriptMessage[] = [];
const isOffered = () => screen.queryByText(WORDS) !== null;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  Object.assign(app, {
    asks: [],
    dismissals: {},
    mode: "unfocused",
    openedSettings: 0,
    promptAnswer: "allowed",
    promptUp: undefined,
    requests: 0,
    status: "not-asked" satisfies Status,
  });
  messages = [sent(0)];
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("offers a minute into the turn, and goes as the turn ends", async () => {
  const { rerender } = renderWithProviders(offer());
  await pass(59_000);
  expect(isOffered()).toBe(false);
  await pass(2000);
  expect(isOffered()).toBe(true);

  rerender(offer({ isAgentRunning: false }));
  await pass(1000);
  expect(isOffered()).toBe(false);
});

it("waits out a turn that starts before its message is here", async () => {
  messages = [sent(3600), said("assistant", 3000)];
  const { rerender } = renderWithProviders(offer());
  await pass(500);
  expect(isOffered()).toBe(false);
  rerender(offer({ messages: [...messages, sent(0)] }));
  await pass(30_000);
  expect(isOffered()).toBe(false);
});

it.each([
  ["macOS has not answered", { status: undefined }],
  ["the status is unknown", { status: "unknown" }],
  ["they are allowed", { status: "allowed" }],
  ["they arrive without banners", { status: "provisional" }],
  ["the person chose never in Settings", { mode: "never" }],
  ["a permission card is up", { asks: [{ id: "ask", kind: "folder" }] }],
])("offers nothing while %s", async (_, state) => {
  Object.assign(app, state);
  renderWithProviders(offer());
  await pass(120_000);
  expect(isOffered()).toBe(false);
});

it("gives way to a question's card", async () => {
  const { rerender } = renderWithProviders(offer());
  await pass(61_000);
  expect(isOffered()).toBe(true);
  rerender(offer({ isQuestionUp: true }));
  await pass(1000);
  expect(isOffered()).toBe(false);
});

it("Allow raises macOS's prompt, and the row goes once allowed", async () => {
  renderWithProviders(offer());
  await pass(61_000);
  fireEvent.click(screen.getByRole("button", { name: "Allow" }));
  await pass(1000);
  expect(app.requests).toBe(1);
  expect(isOffered()).toBe(false);
});

it("keeps Allow while macOS's prompt is up and the window comes back", async () => {
  let answerPrompt = () => {};
  app.promptUp = new Promise((resolve) => {
    answerPrompt = resolve;
  });
  const { queryClient } = renderWithProviders(offer());
  await pass(61_000);
  fireEvent.click(screen.getByRole("button", { name: "Allow" }));
  await pass(0);

  // What macOS says until its prompt is answered.
  app.status = "denied";
  act(() => {
    queryClient.setQueryData(
      rpcClient.utils.events.windowFocusChanged.experimental_liveKey(),
      { focused: 1 },
    );
  });
  await pass(1000);
  expect(screen.queryByRole("button", { name: "Allow" })).not.toBeNull();

  answerPrompt();
  await pass(1000);
  expect(isOffered()).toBe(false);
});

it("takes a no to macOS's prompt as Not now", async () => {
  app.promptAnswer = "denied";
  renderWithProviders(offer());
  await pass(61_000);
  fireEvent.click(screen.getByRole("button", { name: "Allow" }));
  await pass(1000);
  expect(app.requests).toBe(1);
  expect(app.dismissals).toHaveProperty("notifications-offer");
  expect(isOffered()).toBe(false);
});

it("opens System Settings where macOS was refused, since it asks once", async () => {
  app.status = "denied";
  renderWithProviders(offer());
  await pass(61_000);
  fireEvent.click(screen.getByRole("button", { name: "Open System Settings" }));
  await pass(0);
  expect(app).toMatchObject({ openedSettings: 1, requests: 0 });
});

it("goes once notifications are turned on in System Settings and the window is back", async () => {
  app.status = "denied";
  const { queryClient } = renderWithProviders(offer());
  await pass(61_000);
  expect(isOffered()).toBe(true);

  app.status = "allowed";
  act(() => {
    queryClient.setQueryData(
      rpcClient.utils.events.windowFocusChanged.experimental_liveKey(),
      { focused: 1 },
    );
  });
  await pass(1000);
  expect(isOffered()).toBe(false);
});

it("Not now is kept, so a later chat is not offered it", async () => {
  const { unmount } = renderWithProviders(offer());
  await pass(61_000);
  fireEvent.click(screen.getByRole("button", { name: "Not now" }));
  await pass(1000);
  expect(isOffered()).toBe(false);
  unmount();

  // Its own atoms and cache, as after a relaunch.
  messages = [sent(0)];
  renderWithProviders(offer());
  await pass(120_000);
  expect(isOffered()).toBe(false);
});

it("leaves its place in the reply box to the chat's note", async () => {
  const box = (hasNote: boolean) => (
    <PromptInput
      draftKey={{ chatId: CHAT, scope: "chat" }}
      isLoading={false}
      modelURI={undefined}
      note={
        hasNote
          ? {
              holdsSend: false,
              rank: "stop",
              render: () => (
                <ReplyNote icon={InfoIcon} tone="neutral">
                  Out of usage
                </ReplyNote>
              ),
            }
          : undefined
      }
      offer={<p>{WORDS}</p>}
      onModelChange={() => undefined}
      onSubmit={() => undefined}
    />
  );
  const { rerender } = renderWithProviders(box(false));
  await pass(0);
  expect(isOffered()).toBe(true);
  rerender(box(true));
  await pass(0);
  expect(screen.queryByText("Out of usage")).not.toBeNull();
  expect(isOffered()).toBe(false);
});

import { generateText } from "ai";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { withResolvers } from "radashi";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createSystemMessage } from "../../agents/shared";
import { type ChatId } from "../../schemas/chat-id";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { type SessionMessage } from "../../schemas/session/message";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { createMockAIGatewayModel } from "../../test/helpers/mock-ai-gateway-model";
import { NO_MODELS } from "../../test/helpers/no-models";
import { recordingWorkspace } from "../../test/helpers/recording-workspace";
import { usePlaces } from "../../test/helpers/use-places";
import { ChatWrites } from "../chat-writes";
import { installReporter } from "../reporter";
import { closeHeldStores } from "../synced-store/held-stores";
import { chatById as readChat, markChatRead, markChatUnread } from "./chats";
import { liveChatList, refreshChatRow } from "./live-chat-list";
import { questionFrom, replyQuestion as askReply } from "./reply-check";
import { whileReplyChecked } from "./reply-under-check";

// The one call to a model, answered here.
vi.mock(import("ai"), async (importOriginal) => ({
  ...(await importOriginal()),
  generateText: vi.fn() as never,
}));
vi.mock(import("@instrument-org/ai-gateway"), async (importOriginal) => ({
  ...(await importOriginal()),
  fetchAISDKModel: () =>
    Promise.resolve({ ok: true, value: { provider: "test" } } as never),
}));
// No turn runs in these tests, so nothing of a chat's is at work.
vi.mock(import("./activity"), async (importOriginal) => ({
  ...(await importOriginal()),
  chatActivity: () => Promise.resolve({ running: [] }),
}));

const QUESTION = "Swap the pretzels or leave them out?";
const workspace = recordingWorkspace();
const inFront = new Set<ChatId>();
let root: string;
let minute = 0;

const chatById = (id: ChatId) => readChat(workspace, id);
const replyQuestion = (chat: { id: ChatId; sessionId: StoreId.Session }) =>
  askReply({
    ...chat,
    models: NO_MODELS,
    tabHost: { isChatInFront: (id) => Promise.resolve(inFront.has(id)) },
  });

beforeEach(() => {
  inFront.clear();
  root = fs.mkdtempSync(path.join(os.tmpdir(), "reply-check-"));
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(path.join(root, "chats")),
    rootDir: WorkspaceDirSchema.parse(root),
    workspaceMachineDir: AbsolutePathSchema.parse(path.join(root, "machine")),
  });
  vi.mocked(generateText)
    .mockReset()
    .mockResolvedValue({
      text: `They asked for the snack order, which isn't placed.\nWAITING: ${QUESTION}`,
    } as never);
});

afterEach(async () => {
  await closeHeldStores();
  fs.rmSync(root, { force: true, recursive: true });
});

async function says(
  sessionId: StoreId.Session,
  role: "assistant" | "user",
  text: string,
  { scheduled = false }: { scheduled?: boolean } = {},
) {
  const id = StoreId.newMessageId();
  const createdAt = new Date(Date.UTC(2026, 8, 16, 12, (minute += 1)));
  const metadata = () => ({
    createdAt,
    id: StoreId.newPartId(),
    messageId: id,
    sessionId,
  });
  const words = { metadata: metadata(), text, type: "text" as const };
  const message: SessionMessage.WithParts =
    role === "user"
      ? {
          id,
          metadata: { createdAt, sessionId },
          parts: [
            words,
            ...(scheduled
              ? [
                  {
                    data: {
                      by: "schedule" as const,
                      name: "Snacks",
                      timeZone: "America/Chicago",
                    },
                    metadata: metadata(),
                    type: "data-scheduledRun" as const,
                  },
                ]
              : []),
          ],
          role,
        }
      : {
          id,
          metadata: {
            aiGatewayModel: createMockAIGatewayModel(),
            createdAt,
            finishedAt: createdAt,
            finishReason: "stop",
            modelId: "claude-haiku-5-5",
            providerId: "anthropic",
            sessionId,
          },
          parts: [words],
          role,
        };
  const saved = await ChatWrites.saveMessageWithParts(
    message,
    await chatFor(sessionId),
  );
  expect(saved.isOk()).toBe(true);
}

/** A chat whose reply asks in its words, left unread as a chat settling is. */
async function chatAsking(options?: { scheduled?: boolean }) {
  const sessionId = StoreId.newSessionId();
  const id = await chatFor(sessionId);
  await says(sessionId, "user", "Reorder the office snacks every Monday");
  await says(sessionId, "user", "Reorder the snacks from last week", options);
  await says(
    sessionId,
    "assistant",
    "The cart is ready, but the pretzels are out of stock. Should I swap them or leave them out?",
  );
  const context = createSystemMessage({
    agentName: "instrument",
    now: new Date(Date.UTC(2026, 8, 16, 13)),
    sessionId,
    text: "You are Instrument.",
  });
  expect((await ChatWrites.saveMessageWithParts(context, id)).isOk()).toBe(
    true,
  );
  await markChatUnread(id, { byUser: false });
  return { id, sessionId };
}

describe("questionFrom", () => {
  it.each([
    [`Not placed yet.\nWAITING: ${QUESTION}`, QUESTION],
    [`Not placed yet.\n**WAITING:** "${QUESTION}"`, QUESTION],
    ["The order is placed.\nOFFER", undefined],
    ["The order is placed, not WAITING: on anything.\nDONE", undefined],
    ["Not placed yet.\nWAITING", undefined],
    [`Not placed yet.\nWAITING: ${"this or that ".repeat(12)}`, undefined],
    ["", undefined],
  ])("reads %j as %j", (answer, question) => {
    expect(questionFrom(answer)).toBe(question);
  });
});

describe("replyQuestion", () => {
  it("has the chat wait on the question until it is opened", async () => {
    const chat = await chatAsking();
    expect(await chatById(chat.id)).toMatchObject({ status: "idle" });

    expect(await replyQuestion(chat)).toBe(QUESTION);
    expect(await chatById(chat.id)).toMatchObject({
      latest: { kind: "question", text: QUESTION },
      status: "waiting",
    });

    await markChatRead(chat.id);
    expect(await chatById(chat.id)).toMatchObject({
      latest: { kind: "reply" },
      status: "idle",
    });
  });

  it("stops waiting once the person writes, unread or not", async () => {
    const chat = await chatAsking();
    expect(await replyQuestion(chat)).toBe(QUESTION);
    await says(chat.sessionId, "user", "Leave them out");
    expect((await chatById(chat.id))?.status).not.toBe("waiting");
  });

  it("asks once for everything that wants to know of one reply", async () => {
    const chat = await chatAsking();
    expect(
      await Promise.all([replyQuestion(chat), replyQuestion(chat)]),
    ).toEqual([QUESTION, QUESTION]);
    await replyQuestion(chat);
    expect(generateText).toHaveBeenCalledTimes(1);
  });

  it("asks nothing of a chat in front of the person", async () => {
    const chat = await chatAsking();
    inFront.add(chat.id);
    expect(await replyQuestion(chat)).toBeUndefined();
    expect(generateText).not.toHaveBeenCalled();
  });

  it("leaves a scheduled run to its own check", async () => {
    const chat = await chatAsking({ scheduled: true });
    expect(await replyQuestion(chat)).toBeUndefined();
    expect(generateText).not.toHaveBeenCalled();
  });

  it("reports a check that fails, and not one that runs out of time", async () => {
    const reported = vi.fn();
    const restore = installReporter(reported);
    try {
      const slow = await chatAsking();
      vi.mocked(generateText).mockRejectedValue(
        new DOMException("Timed out", "TimeoutError"),
      );
      expect(await replyQuestion(slow)).toBeUndefined();
      expect(reported).not.toHaveBeenCalled();

      const broken = await chatAsking();
      vi.mocked(generateText).mockRejectedValue(new Error("refused"));
      expect(await replyQuestion(broken)).toBeUndefined();
      expect(reported).toHaveBeenCalledOnce();
    } finally {
      restore();
    }
  });

  it("says nothing waits when the check fails", async () => {
    const chat = await chatAsking();
    vi.mocked(generateText).mockRejectedValue(new Error("offline"));
    expect(await replyQuestion(chat)).toBeUndefined();
    expect(await chatById(chat.id)).toMatchObject({ status: "idle" });
  });
});

describe("the chat list while a reply is checked", () => {
  /** Each way the list shows the chat in turn, from before its reply is checked. */
  async function shownThrough(answer: string) {
    const chat = await chatAsking();
    await markChatRead(chat.id);
    const listening = new AbortController();
    const shown: string[] = [];
    const following = (async () => {
      for await (const rows of liveChatList(workspace, listening.signal)) {
        const row = rows.find(({ id }) => id === chat.id);
        const now = `${row?.unread ? "unread" : "read"}, ${row?.status}`;
        if (now !== shown.at(-1)) {
          shown.push(now);
        }
      }
    })().catch(() => undefined);
    await vi.waitFor(() => {
      expect(shown).toHaveLength(1);
    });

    const call = withResolvers<never>();
    vi.mocked(generateText).mockReturnValue(call.promise);
    const checked = whileReplyChecked(chat.id, () => replyQuestion(chat));
    await markChatUnread(chat.id, { byUser: false });
    await refreshChatRow(chat.id);
    // The mark is saved at once, for a notification or a quit meanwhile.
    expect(await chatById(chat.id)).toMatchObject({ unread: true });
    expect(shown).toEqual(["read, idle"]);

    call.resolve({ text: answer } as never);
    await checked;
    await vi.waitFor(() => {
      expect(shown.at(-1)).toMatch(/^unread/);
    });
    listening.abort();
    await following;
    return shown;
  }

  it("never shows a reply that asks something as one that doesn't", async () => {
    expect(
      await shownThrough(`Not placed.\nWAITING: ${QUESTION}`),
    ).not.toContain("unread, idle");
  });

  it("shows a reply that asks nothing as unread once the check says so", async () => {
    expect(await shownThrough("The order is placed.\nDONE")).toEqual([
      "read, idle",
      "unread, idle",
    ]);
  });
});

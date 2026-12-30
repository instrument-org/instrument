import { err, ok } from "neverthrow";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ensureChat } from "../../lib/chat/chat-records";
import { nameChat } from "../../lib/chat/chat-name";
import { chatIsWorking } from "../../lib/chat/chats";
import { startChatRetitle } from "../../lib/chat/retitle";
import { chatModelURI } from "../../lib/chat-settings";
import { ChatReads } from "../../lib/chat-reads";
import { StoreId } from "../../schemas/store-id";
import { createMockAIGatewayModel } from "../../test/helpers/mock-ai-gateway-model";
import { writeMessage } from "../../test/helpers/told-history";
import { type ChatId } from "../../schemas/chat-id";
import { publisher } from "../publisher";
import { createMockServices } from "../../test/helpers/mock-services";
import { recordingWorkspace } from "../../test/helpers/recording-workspace";
import { NO_MODELS } from "../../test/helpers/no-models";

const workspace = recordingWorkspace();

vi.mock(import("../../lib/chat/chats"), async (importOriginal) => ({
  ...(await importOriginal()),
  chatIsWorking: vi.fn(),
}));

// The titler, and the model the chat would ask, without a model call.
vi.mock(import("../../lib/chat/chat-name"), async (importOriginal) => ({
  ...(await importOriginal()),
  nameChat: vi.fn(),
}));
vi.mock(import("../../lib/chat-settings"), async (importOriginal) => ({
  ...(await importOriginal()),
  chatModelURI: vi.fn(),
}));
vi.mock(import("@instrument-org/ai-gateway"), async (importOriginal) => ({
  ...(await importOriginal()),
  // Only `ok` and `value` are read; the Result class behind the real return
  // is not a dependency of this package.
  fetchModel: () =>
    Promise.resolve({ ok: true, value: createMockAIGatewayModel() }) as never,
}));

beforeAll(() => {
  startChatRetitle(createMockServices({ models: NO_MODELS, workspace }));
});

beforeEach(() => {
  vi.mocked(chatIsWorking).mockResolvedValue(false);
  vi.mocked(chatModelURI).mockResolvedValue(createMockAIGatewayModel().uri);
  vi.mocked(nameChat).mockReset();
});

describe("a chat with nothing to name", () => {
  async function says(
    chatId: ChatId,
    sessionId: StoreId.Session,
    text: string,
    role: "assistant" | "user" = "user",
  ) {
    await writeMessage(chatId, sessionId, role, [{ text, type: "text" }]);
  }

  async function sessionOf(chatId: ChatId, sessionId: StoreId.Session) {
    return (await ChatReads.session({ chatId, sessionId }))._unsafeUnwrap();
  }

  /** Settles the chat and waits for the retitle that hears it to finish. */
  async function settles(chatId: ChatId, sessionId: StoreId.Session) {
    const before = vi.mocked(chatModelURI).mock.calls.length;
    publisher.publish("chat.settled", { id: chatId, sessionId });
    // The retitle reads the chat's model only once it has decided to try, so
    // a settle it skips is waited out instead.
    await new Promise((resolve) => setTimeout(resolve, 50));
    return vi.mocked(chatModelURI).mock.calls.length > before;
  }

  const unnameable = err({ message: "No title generated", originalError: {} });

  // Seen: a "hey" chat settled as "Untitled chat" after the third message,
  // whose fourth asked for photos of dogs and never named it.
  it("is named by a late ask, tried once per message the person sends", async () => {
    vi.mocked(nameChat).mockResolvedValue(unnameable);
    const sessionId = StoreId.newSessionId();
    const chatId = await ensureChat(sessionId, "hi");
    for (const said of ["hi", "hey", "you there?"]) {
      await says(chatId, sessionId, said);
      await says(chatId, sessionId, "Hi! What can I help with?", "assistant");
      expect(await settles(chatId, sessionId)).toBe(true);
      // A task waking the chat, with nothing new from the person.
      expect(await settles(chatId, sessionId)).toBe(false);
    }
    expect(vi.mocked(nameChat)).toHaveBeenCalledTimes(3);
    expect((await sessionOf(chatId, sessionId)).titleSettledAt).toBeUndefined();

    vi.mocked(nameChat).mockResolvedValue(ok("Photos of otters"));
    await says(chatId, sessionId, "find me photos of otters");
    await says(chatId, sessionId, "Here are three otter photos.", "assistant");
    await settles(chatId, sessionId);
    await vi.waitFor(async () => {
      const session = await sessionOf(chatId, sessionId);
      expect(session.title).toBe("Photos of otters");
      expect(session.titleSettledAt).toBeDefined();
    });
  });
});

import {
  createCommandContext,
  EMPTY_BYTES,
  encodeUtf8ToBytes,
  InMemoryFs,
} from "just-bash";
import { beforeEach, describe, expect, it } from "vitest";

import { type WorkspaceAppsConfig } from "../../types";
import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { createMockChatConfig } from "../../test/helpers/mock-chat-config";
import {
  beginSetupChangeTracking,
  consumeSetupChanges,
} from "../setup-changes";
import { withTurnContext } from "../turn-context";
import { createAppCommand } from "./app";
import { createMockServices } from "../../test/helpers/mock-services";

/**
 * Each `app` command that rewrites an app credits the turn with it, so the
 * next message does not tell the agent its own write was made outside the
 * conversation.
 */
let chats = 0;

describe("app commands and the turn's setup changes", () => {
  let chatId: ReturnType<typeof ChatIdSchema.parse>;
  let sessionId: StoreId.Session;
  let apps: WorkspaceAppsConfig;

  beforeEach(async () => {
    chatId = ChatIdSchema.parse(`app-setup-changes-${++chats}`);
    sessionId = StoreId.newSessionId();
    ({
      services: { apps },
    } = createMockChatConfig(chatId));
    await chatFor(sessionId, chatId);
  });

  async function app(args: string[], stdin = EMPTY_BYTES) {
    const result = await createAppCommand({
      chatId,
      role: "chat",
      services: createMockServices({ apps, personData: {} }),
      sessionId,
    }).execute(
      args,
      createCommandContext({
        cwd: "/Users/me/chat",
        env: new Map<string, string>(),
        fs: new InMemoryFs(),
        stdin,
      }),
    );
    expect(result.stderr).toBe("");
    return result;
  }

  /** What one turn running `args` changed. */
  async function changesOf(args: string[], stdin = EMPTY_BYTES) {
    const turn = { id: chatId, sessionId };
    beginSetupChangeTracking(turn);
    await withTurnContext(turn, () => app(args, stdin));
    return consumeSetupChanges(apps, turn);
  }

  it.each([
    ["guide", ["guide"], "GET /me says who it is."],
    ["account", ["account", "me@example.com"], undefined],
  ] as const)(
    "credits the turn with %s",
    async (_, [command, ...rest], text) => {
      const slug = `setup-${chats}`;
      await app([
        "new",
        slug,
        "--name",
        `Setup ${chats}`,
        "--api",
        "https://api.unknown.invalid/v1",
        "--test",
        "/me",
        "--auth",
        "none",
      ]);

      await expect(
        changesOf(
          [command, slug, ...rest],
          text === undefined ? EMPTY_BYTES : encodeUtf8ToBytes(text),
        ),
      ).resolves.toEqual([
        { change: "changed", id: slug, kind: "app", name: `Setup ${chats}` },
      ]);
    },
  );
});

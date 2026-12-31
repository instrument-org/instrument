import {
  type AIGatewayModel,
  type AIGatewayModelURI,
  type AIGatewayProviderConfig,
} from "@instrument-org/ai-gateway";
import { CLAUDE_ACCOUNT_PROVIDER_CONFIG } from "@instrument-org/shared";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { createMockAIGatewayModel } from "../../test/helpers/mock-ai-gateway-model";
import { createMockServices } from "../../test/helpers/mock-services";
import { PERSON_ALLOWS } from "../../test/helpers/person-allows";
import { recordingWorkspace } from "../../test/helpers/recording-workspace";
import { removeChatsDir } from "../../test/helpers/remove-chats-dir";
import { createStubBrowserConfig } from "../../test/helpers/stub-browser-config";
import { usePlaces } from "../../test/helpers/use-places";
import { createMemoryAppsConfig } from "../apps/memory-config";
import { chatModelURI, setChatModel } from "../chat-settings";
import { ChatWrites } from "../chat-writes";
import { type ModelAccess } from "../model-access/model-access";
import { forgetChatFolders } from "../record-folders";
import { chatRecords } from "../records/chat-records";
import { DEVICE_B } from "../records/test-records";
import { updateSessionTitle } from "../update-session-title";
import { askActionsFor } from "./ask-actions";
import { answerAsksHere } from "./tasks-elsewhere";
import { askTurnElsewhere, runAskedTurnHere } from "./turns-elsewhere";
import { NO_MODELS } from "../../test/helpers/no-models";

const FIRST = "claude-account";
const SECOND = "claude-account-mb2k1x9f";
const OPUS = "claude-opus-5.5";
const SONNET = "claude-sonnet-5.5";

let rootDir: string;

beforeEach(async () => {
  rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "ask-actions-"));
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(path.join(rootDir, "chats")),
    // Settings the suite writes are this computer's own.
    deviceId: chatRecords().device,
    rootDir: WorkspaceDirSchema.parse(rootDir),
  });
  forgetChatFolders();
});

afterEach(async () => {
  forgetChatFolders();
  await removeChatsDir(rootDir);
});

function claudeModel(account: string, canonicalId: string) {
  return createMockAIGatewayModel({
    author: "anthropic",
    canonicalId,
    provider: CLAUDE_ACCOUNT_PROVIDER_CONFIG.type,
    providerConfigId: account,
  });
}

/** A computer signed in to these Claude accounts, in this order, each listing these models. */
function signedInTo(
  accounts: Record<string, string[]>,
  access: Partial<ModelAccess> = {},
): ModelAccess {
  const lists = new Map(
    Object.entries(accounts).map(
      ([account, ids]): [string, AIGatewayModel.Type[]] => [
        account,
        ids.map((id) => claudeModel(account, id)),
      ],
    ),
  );
  return {
    getAIProviderConfigs: () =>
      [...lists.keys()].map(
        // Only what finding a model in a cached list reads.
        (account) =>
          ({
            cacheIdentifier: account,
            id: account,
            type: CLAUDE_ACCOUNT_PROVIDER_CONFIG.type,
          }) as unknown as AIGatewayProviderConfig.Type,
      ),
    modelCache: {
      read: (cacheIdentifier) => lists.get(cacheIdentifier),
      write: () => undefined,
    },
    ...access,
  };
}

function servicesWith(models: ModelAccess) {
  return createMockServices({
    apps: createMemoryAppsConfig(),
    browser: createStubBrowserConfig(),
    models,
    personData: {},
    preferences: PERSON_ALLOWS,
    tabHost: {},
    workspace: recordingWorkspace(),
  });
}

/** A titled chat, so none is generated, with a message and the model it was last sent with. */
async function chatOn(model?: AIGatewayModelURI.Type) {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  const createdAt = new Date();
  const messageId = StoreId.newMessageId();
  (
    await ChatWrites.saveMessageWithParts(
      {
        id: messageId,
        metadata: { createdAt, sessionId },
        parts: [
          {
            metadata: {
              createdAt,
              id: StoreId.newPartId(),
              messageId,
              sessionId,
            },
            text: "Summarize the notes.",
            type: "text",
          },
        ],
        role: "user",
      },
      chatId,
    )
  )._unsafeUnwrap();
  await updateSessionTitle({ chatId, sessionId, title: "Notes" });
  if (model) {
    (await setChatModel(NO_MODELS, chatId, model))._unsafeUnwrap();
  }
  return { chatId, messageId, sessionId };
}

function listed(id: string, connection?: string) {
  return {
    ...(connection !== undefined && { connection }),
    id,
    name: id,
    provider: CLAUDE_ACCOUNT_PROVIDER_CONFIG.type,
  };
}

/** The chat's model setting once this computer has run a turn another device asked of it. */
async function modelAfterAsk({
  asks,
  chat,
  models,
  on,
}: {
  asks: string;
  chat: Awaited<ReturnType<typeof chatOn>>;
  models: ModelAccess;
  /** The connection the ask names, where the person picked one. */
  on?: string;
}) {
  const services = servicesWith(models);
  (
    await ChatWrites.deviceAsk(chat.chatId, chat.sessionId, {
      at: new Date(),
      device: chatRecords().device,
      from: DEVICE_B,
      id: StoreId.newSessionId(),
      kind: "turn",
      turn: { message: chat.messageId, model: listed(asks, on) },
    })
  )._unsafeUnwrap();
  await answerAsksHere(
    services.workspace,
    chat.chatId,
    askActionsFor(services),
  );
  return await chatModelURI(models, chat.chatId);
}

describe("a turn asked of a computer with two accounts of one plan", () => {
  const BOTH = { [FIRST]: [OPUS, SONNET], [SECOND]: [OPUS, SONNET] };

  it.each([
    { asks: OPUS, name: "on the chat's own model" },
    { asks: SONNET, name: "on another model" },
  ])("stays on the chat's account, $name", async ({ asks }) => {
    const chat = await chatOn(claudeModel(SECOND, OPUS).uri);

    expect(await modelAfterAsk({ asks, chat, models: signedInTo(BOTH) })).toBe(
      claudeModel(SECOND, asks).uri,
    );
  });

  it.each([
    { name: "a chat on the other one", uri: claudeModel(SECOND, OPUS).uri },
    { name: "a new chat", uri: undefined },
  ])("runs $name on the account the ask names", async ({ uri }) => {
    const models = signedInTo(BOTH, {
      defaultModelURI: () => Promise.resolve(claudeModel(SECOND, OPUS).uri),
    });

    expect(
      await modelAfterAsk({
        asks: OPUS,
        chat: await chatOn(uri),
        models,
        on: FIRST,
      }),
    ).toBe(claudeModel(FIRST, OPUS).uri);
  });

  it("stays on the chat's account where the one the ask names is gone", async () => {
    const chat = await chatOn(claudeModel(SECOND, OPUS).uri);

    expect(
      await modelAfterAsk({
        asks: OPUS,
        chat,
        models: signedInTo(BOTH),
        on: "claude-account-gone",
      }),
    ).toBe(claudeModel(SECOND, OPUS).uri);
  });

  it("starts a new chat on the default model's account", async () => {
    const models = signedInTo(BOTH, {
      defaultModelURI: () => Promise.resolve(claudeModel(SECOND, OPUS).uri),
    });

    expect(
      await modelAfterAsk({ asks: SONNET, chat: await chatOn(), models }),
    ).toBe(claudeModel(SECOND, SONNET).uri);
  });

  it("goes through the account this computer remembered for a chat set on another", async () => {
    const chat = await chatOn(claudeModel("claude-account-theirs", OPUS).uri);
    const models = signedInTo(BOTH, {
      modelRoutes: {
        read: () => ({
          [`${CLAUDE_ACCOUNT_PROVIDER_CONFIG.type}:${OPUS}`]: SECOND,
        }),
        remember: () => undefined,
        unavailable: () => new Set(),
      },
    });

    expect(await modelAfterAsk({ asks: SONNET, chat, models })).toBe(
      claudeModel(SECOND, SONNET).uri,
    );
  });

  it.each<{ accounts: Record<string, string[]>; name: string }>([
    {
      accounts: { [FIRST]: [SONNET], "claude-account-third": [SONNET] },
      name: "is gone",
    },
    {
      accounts: {
        [FIRST]: [SONNET],
        "claude-account-third": [SONNET],
        [SECOND]: [OPUS],
      },
      name: "doesn't list the model",
    },
  ])(
    "takes the first account that lists the model where the chat's $name",
    async ({ accounts }) => {
      const chat = await chatOn(claudeModel(SECOND, OPUS).uri);

      expect(
        await modelAfterAsk({
          asks: SONNET,
          chat,
          models: signedInTo(accounts),
        }),
      ).toBe(claudeModel(FIRST, SONNET).uri);
    },
  );

  it("stays on the chat's account with Run here, whichever was picked on the other computer", async () => {
    const chat = await chatOn(claudeModel(SECOND, OPUS).uri);
    const models = signedInTo(BOTH);
    await askTurnElsewhere({
      chatId: chat.chatId,
      device: DEVICE_B,
      message: chat.messageId,
      // The other computer's own first account, of the same id as this one's.
      model: listed(SONNET, FIRST),
    });

    expect(
      await runAskedTurnHere({
        chatId: chat.chatId,
        services: servicesWith(models),
      }),
    ).toBe(true);
    expect(await chatModelURI(models, chat.chatId)).toBe(
      claudeModel(SECOND, SONNET).uri,
    );
  });
});

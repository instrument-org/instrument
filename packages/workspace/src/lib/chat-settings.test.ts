import { AIGatewayModelURI } from "@instrument-org/ai-gateway";
import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { chatFor } from "../test/helpers/chat-record";
import {
  chatModelURI,
  chatModelURIElsewhere,
  chatSchedule,
  setChatModel,
} from "./chat-settings";
import { ChatWrites } from "./chat-writes";
import { chatDir, sessionOfChat } from "./record-folders";
import { chatRecords } from "./records/chat-records";
import { parseRecordFileName } from "./records/file-names";
import { getWorkspaceConfig, setWorkspaceConfig } from "./workspace-config";
import { DeviceIdSchema } from "../schemas/device-id";

const GLM = AIGatewayModelURI.Schema.parse(
  "zai-org/glm-5.3-flash?provider=openrouter&providerConfigId=mock-provider-config-id",
);
const OPUS = AIGatewayModelURI.Schema.parse(
  "anthropic/claude-opus-5.5?provider=openrouter&providerConfigId=mock-provider-config-id",
);
const CLAUDE = AIGatewayModelURI.Schema.parse(
  "anthropic/claude-opus-5.5?provider=claude-account&providerConfigId=claude-account",
);

/** Every line of the chat's settings files. */
async function settingsLines(chatId: Parameters<typeof chatDir>[0]) {
  const names = (await fs.readdir(chatDir(chatId))).filter(
    (name) => parseRecordFileName(name)?.kind === "settings",
  );
  const texts = await Promise.all(
    names.map((name) => fs.readFile(path.join(chatDir(chatId), name), "utf8")),
  );
  return texts.flatMap((text) => text.trimEnd().split("\n"));
}

describe("the chat's model", () => {
  it("is none until the composer sends with one", async () => {
    expect(await chatModelURI(await chatFor())).toBeUndefined();
  });

  it("is the newest pick, and the same pick again writes nothing", async () => {
    const chatId = await chatFor();

    (await setChatModel(chatId, GLM))._unsafeUnwrap();
    (await setChatModel(chatId, OPUS))._unsafeUnwrap();
    (await setChatModel(chatId, OPUS))._unsafeUnwrap();

    expect(await chatModelURI(chatId)).toBe(OPUS);
    expect(await settingsLines(chatId)).toHaveLength(2);
  });

  it("reads a model this build cannot parse as none", async () => {
    const chatId = await chatFor();
    const sessionId = sessionOfChat(chatId);
    if (!sessionId) {
      throw new Error("expected the chat's session");
    }

    (
      await ChatWrites.setting(chatId, sessionId, {
        field: "model",
        value: "retired/provider-model",
      })
    )._unsafeUnwrap();

    expect(await chatModelURI(chatId)).toBeUndefined();
  });

  describe("chosen on another computer", () => {
    /** The chat's model, chosen for a connection of another computer's. */
    async function chosenThere(value = OPUS) {
      const chatId = await chatFor();
      const sessionId = sessionOfChat(chatId);
      if (!sessionId) {
        throw new Error("expected the chat's session");
      }
      const device = DeviceIdSchema.parse("dev_0THERMAC");
      const line = {
        at: new Date().toISOString(),
        device,
        field: "model",
        seq: 0,
        session: sessionId,
        t: "set",
        value,
      };
      await fs.writeFile(
        path.join(chatDir(chatId), `settings.${device}.jsonl`),
        `${JSON.stringify(line)}\n`,
      );
      await chatRecords().catchUp(chatId);
      return chatId;
    }

    // Only what a route reads.
    const OPENROUTER_HERE = {
      cacheIdentifier: "here",
      id: "here",
      type: "openrouter",
    } as unknown as ReturnType<
      ReturnType<typeof getWorkspaceConfig>["getAIProviderConfigs"]
    >[number];
    const config = getWorkspaceConfig();
    afterEach(() => {
      setWorkspaceConfig(config);
    });

    it.each([
      { cached: [], reads: GLM },
      // Its models are still to come, and may have it.
      { cached: undefined, reads: OPUS },
    ])(
      "reads as $reads with its kind of connection here listing $cached",
      async ({ cached, reads }) => {
        setWorkspaceConfig({
          ...config,
          defaultModelURI: () => Promise.resolve(GLM),
          getAIProviderConfigs: () => [OPENROUTER_HERE],
          modelCache: { ...config.modelCache, read: () => cached },
        });
        const chatId = await chosenThere();

        expect(await chatModelURI(chatId)).toBe(reads);
        expect(await chatModelURIElsewhere(chatId)).toBe(
          reads === OPUS ? undefined : OPUS,
        );
      },
    );

    it("stays the model chosen there while Claude Code can't be read", async () => {
      setWorkspaceConfig({
        ...config,
        claudeAccount: {
          isRead: () => false,
          status: () => Promise.reject(new Error("timed out")),
          statusKnown: () => Promise.resolve(),
          usage: () => Promise.resolve(null),
        },
        defaultModelURI: () => Promise.resolve(GLM),
      });

      expect(await chatModelURI(await chosenThere(CLAUDE))).toBe(CLAUDE);
    });
  });
});

describe("the chat's schedule", () => {
  it("says when the chat is archived, which the scheduler runs none of", async () => {
    const chatId = await chatFor();
    const sessionId = sessionOfChat(chatId);
    if (!sessionId) {
      throw new Error("expected the chat's session");
    }
    (
      await ChatWrites.setting(chatId, sessionId, {
        field: "schedule",
        value: {
          name: "Morning paper",
          paused: false,
          rule: { start: "2036-01-03T09:00:00", timeZone: "Europe/London" },
          runsOn: DeviceIdSchema.parse("dev_7Q2M4K9X"),
        },
      })
    )._unsafeUnwrap();
    expect(await chatSchedule(chatId)).toMatchObject({ archived: false });

    (
      await ChatWrites.setting(chatId, sessionId, {
        field: "archived",
        value: true,
      })
    )._unsafeUnwrap();
    expect(await chatSchedule(chatId)).toMatchObject({ archived: true });
  });
});

import { AIGatewayModelURI } from "@instrument-org/ai-gateway";
import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { chatFor } from "../test/helpers/chat-record";
import {
  chatComputer,
  chatModelURI,
  chatModelURIElsewhere,
  chatSchedule,
  scheduledModelHere,
  setChatComputer,
  setChatModel,
  setChatSchedule,
} from "./chat-settings";
import { ChatWrites } from "./chat-writes";
import { chatDir, sessionOfChat } from "./record-folders";
import { chatRecords } from "./records/chat-records";
import { parseRecordFileName } from "./records/file-names";
import { DeviceIdSchema } from "../schemas/device-id";
import { workspacePlaces } from "./workspace-places";
import { usePlaces } from "../test/helpers/use-places";
import { NO_MODELS } from "../test/helpers/no-models";
import { type ModelAccess } from "./model-access/model-access";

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

/** Another device's setting on the chat, newer than any made here, as its file brings it. */
async function otherDeviceSets(
  chatId: Parameters<typeof chatDir>[0],
  field: string,
  value: null | string,
) {
  const device = DeviceIdSchema.parse("dev_0THERMAC");
  const line = {
    at: new Date(Date.now() + 60_000).toISOString(),
    device,
    field,
    seq: 0,
    session: sessionOfChat(chatId),
    t: "set",
    value,
  };
  await fs.writeFile(
    path.join(chatDir(chatId), `settings.${device}.jsonl`),
    `${JSON.stringify(line)}\n`,
  );
  await chatRecords().catchUp(chatId);
}

describe("the chat's model", () => {
  it("is none until the composer sends with one", async () => {
    expect(await chatModelURI(NO_MODELS, await chatFor())).toBeUndefined();
  });

  it("is the newest pick, and the same pick again writes nothing", async () => {
    const chatId = await chatFor();

    (await setChatModel(chatId, GLM))._unsafeUnwrap();
    (await setChatModel(chatId, OPUS))._unsafeUnwrap();
    (await setChatModel(chatId, OPUS))._unsafeUnwrap();

    expect(await chatModelURI(NO_MODELS, chatId)).toBe(OPUS);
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

    expect(await chatModelURI(NO_MODELS, chatId)).toBeUndefined();
  });

  describe("chosen on another computer", () => {
    /** The chat's model, chosen for a connection of another computer's. */
    async function chosenThere(value = OPUS) {
      const chatId = await chatFor();
      await otherDeviceSets(chatId, "model", value);
      return chatId;
    }

    // Only what a route reads.
    const OPENROUTER_HERE = {
      cacheIdentifier: "here",
      id: "here",
      type: "openrouter",
    } as unknown as ReturnType<ModelAccess["getAIProviderConfigs"]>[number];

    it.each([
      { cached: [], reads: GLM },
      // Its models are still to come, and may have it.
      { cached: undefined, reads: OPUS },
    ])(
      "reads as $reads with its kind of connection here listing $cached",
      async ({ cached, reads }) => {
        const models: ModelAccess = {
          defaultModelURI: () => Promise.resolve(GLM),
          getAIProviderConfigs: () => [OPENROUTER_HERE],
          modelCache: { ...NO_MODELS.modelCache, read: () => cached },
        };
        const chatId = await chosenThere();

        expect(await chatModelURI(models, chatId)).toBe(reads);
        expect(await chatModelURIElsewhere(models, chatId)).toBe(
          reads === OPUS ? undefined : OPUS,
        );
      },
    );

    it("is a scheduled chat's to give way, where one picked here is not", async () => {
      // The records the suite sets up are written as a device of their own.
      usePlaces({ deviceId: chatRecords().device });
      const chatId = await chosenThere();
      const schedule = (runsOn = workspacePlaces().deviceId) =>
        setChatSchedule(chatId, {
          name: "Morning paper",
          paused: false,
          rule: { start: "2036-01-03T09:00:00", timeZone: "Europe/London" },
          runsOn,
        });
      expect(await scheduledModelHere(NO_MODELS, chatId)).toBeUndefined();

      (await schedule())._unsafeUnwrap();
      expect(await scheduledModelHere(NO_MODELS, chatId)).toEqual({
        isChosenHere: false,
        modelURI: OPUS,
      });

      (await setChatModel(chatId, GLM))._unsafeUnwrap();
      expect(await scheduledModelHere(NO_MODELS, chatId)).toEqual({
        isChosenHere: true,
        modelURI: GLM,
      });

      (await schedule(DeviceIdSchema.parse("dev_0THERMAC")))._unsafeUnwrap();
      expect(await scheduledModelHere(NO_MODELS, chatId)).toBeUndefined();
    });

    it("stays the model chosen there while Claude Code can't be read", async () => {
      const models: ModelAccess = {
        ...NO_MODELS,
        claudeAccount: {
          isRead: () => false,
          status: () => Promise.reject(new Error("timed out")),
          statusKnown: () => Promise.resolve(),
          usage: () => Promise.resolve(null),
        },
        defaultModelURI: () => Promise.resolve(GLM),
      };

      expect(await chatModelURI(models, await chosenThere(CLAUDE))).toBe(
        CLAUDE,
      );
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

    (
      await ChatWrites.setting(chatId, sessionId, {
        field: "archived",
        value: false,
      })
    )._unsafeUnwrap();
    expect(await chatSchedule(chatId)).toMatchObject({
      archived: false,
      archivedSpans: [
        { from: expect.any(Date) as Date, to: expect.any(Date) as Date },
      ],
    });
  });
});

describe("the chat's computer", () => {
  const STUDIO = DeviceIdSchema.parse("dev_ST0D10XX");

  it("is this computer's own pick, whatever another device picked since", async () => {
    const chatId = await chatFor();
    (await setChatComputer(chatId, STUDIO))._unsafeUnwrap();
    await otherDeviceSets(chatId, "computer", null);
    expect(await chatComputer(chatId)).toBe(STUDIO);

    // Going back is written though the newest pick of all is the same.
    (await setChatComputer(chatId, null))._unsafeUnwrap();
    expect(await chatComputer(chatId)).toBeNull();
  });

  it("is none where only another device picked one", async () => {
    const chatId = await chatFor();
    await otherDeviceSets(chatId, "computer", STUDIO);
    expect(await chatComputer(chatId)).toBeUndefined();
  });
});

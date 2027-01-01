import { okAsync } from "neverthrow";
import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { ChatIdSchema } from "../../schemas/chat-id";
import { type SessionMessagePart } from "../../schemas/session/message-part";
import { StoreId } from "../../schemas/store-id";
import { capabilityContexts } from "../capabilities/context";
import { defineCapability } from "../capabilities/define";
import { dispatch } from "../capabilities/dispatch";
import { ChatWrites } from "../chat-writes";
import {
  appCallOf,
  openStepFacts,
  recordStepMessageSent,
  settleStepFacts,
} from "./step-facts";
import { createMockServices } from "../../test/helpers/mock-services";
import { withTestRecords } from "../../test/helpers/with-test-records";

describe("appCallOf", () => {
  it.each([
    [
      "apps.call",
      { app: "notion", tool: "search" },
      { app: "notion", tool: "search" },
    ],
    [
      "apps.request",
      { app: "api", method: "POST" },
      { app: "api", tool: "POST" },
    ],
    ["apps.tools", { app: "notion" }, undefined],
    ["apps.call", { tool: "search" }, undefined],
  ])("reads %s %j", (capability, input, call) => {
    expect(appCallOf(capability, input)).toEqual(call);
  });
});

describe("a script's images", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Stands in for `images.generate`, making `made` images with `model`. */
  const imagesGenerate = defineCapability({
    input: z.object({ made: z.number(), model: z.string() }),
    name: "images.generate",
    output: z.object({
      images: z.array(z.object({ path: z.string() })),
      model: z.string(),
    }),
    run: ({ made, model }) =>
      Promise.resolve({
        images: Array.from({ length: made }, (_, index) => ({
          path: `poster-${index.toString()}.png`,
        })),
        model,
      }),
    summary: "Makes images.",
    surfaces: { script: {} },
    text: () => "",
  });

  it("go in its shell call's facts, by the model that made them", async () => {
    const saved: SessionMessagePart.Type[] = [];
    vi.spyOn(ChatWrites, "savePart").mockImplementation((part) => {
      saved.push(part);
      return okAsync(part);
    });
    const chatId = ChatIdSchema.parse("2026-12-17-poster");
    const sessionId = StoreId.newSessionId();
    const step = StoreId.newPartId();
    openStepFacts({
      chatId,
      messageId: StoreId.newMessageId(),
      sessionId,
      step,
    });
    const script = capabilityContexts(
      {
        chatId,
        partId: step,
        role: "chat",
        services: createMockServices(),
        sessionId,
      },
      "script",
    )();
    for (const call of [
      { made: 1, model: "openai/gpt-image-2.6-flare" },
      { made: 0, model: "openai/gpt-image-2.6-flare" },
      { made: 2, model: "grok-imagine-image-2.0" },
      { made: 1, model: "openai/gpt-image-2.6-flare" },
    ]) {
      await dispatch("images.generate", call, script, [imagesGenerate]);
    }
    settleStepFacts(step);

    expect(
      saved.map((part) => part.type === "data-stepFacts" && part.data),
    ).toEqual([
      expect.objectContaining({
        imageModels: [
          { count: 2, model: "openai/gpt-image-2.6-flare" },
          { count: 2, model: "grok-imagine-image-2.0" },
        ],
        settled: true,
      }),
    ]);
  });
});

describe("a message a shell call sent another chat", () => {
  const records = withTestRecords();

  it("is in the chat's log while the call still runs", async () => {
    const chatId = ChatIdSchema.parse("2026-12-17-build");
    const sessionId = StoreId.newSessionId();
    await records.service.startSession(chatId, {
      createdAt: new Date(),
      id: sessionId,
    });
    const step = StoreId.newPartId();
    openStepFacts({
      chatId,
      messageId: StoreId.newMessageId(),
      sessionId,
      step,
    });
    recordStepMessageSent(step, {
      chat: ChatIdSchema.parse("notes"),
      text: "The build passed.",
      title: "Release notes",
    });

    const dir = records.dirOf(chatId);
    await vi.waitFor(async () => {
      const logs = await Promise.all(
        (await fs.readdir(dir, { recursive: true }))
          .filter((name) => name.endsWith(".jsonl"))
          .map((name) => fs.readFile(path.join(dir, name), "utf8")),
      );
      expect(logs.join("")).toContain("The build passed.");
    });
    settleStepFacts(step);
  });
});

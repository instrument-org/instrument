import { okAsync } from "neverthrow";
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
  countedAs,
  noteReadOnlyTools,
  openStepFacts,
  settleStepFacts,
} from "./step-facts";

const row = (tool: string, calls: number, failed = 0, app = "notion") => ({
  app,
  calls,
  failed,
  ms: 10,
  tool,
});
const files = (count: number, change: "changed" | "read" = "changed") =>
  Array.from({ length: count }, (_, index) => ({
    change,
    path: `/f${index.toString()}`,
    via: change === "read" ? ("command" as const) : ("disk" as const),
  }));

describe("countedAs", () => {
  it("counts what succeeded of the one tool that changes something", () => {
    expect(countedAs("rows added", [row("add-row", 9, 2)], [])).toEqual([
      { count: 7, label: "rows added" },
    ]);
  });

  it("says nothing when more than one tool changes things", () => {
    expect(
      countedAs("rows added", [row("add-row", 9), row("delete-row", 3)], []),
    ).toEqual([]);
  });

  it("counts reads only for a label about reading", () => {
    noteReadOnlyTools("notion", ["search"]);
    expect(countedAs("pages checked", [row("search", 4)], [])).toEqual([
      { count: 4, label: "pages checked" },
    ]);
    expect(countedAs("rows added", [row("search", 4)], [])).toEqual([]);
    expect(countedAs("pages checked", [row("GET", 4, 0, "api")], [])).toEqual([
      { count: 4, label: "pages checked" },
    ]);
  });

  it("counts files with no app call, past a script and its notes", () => {
    expect(countedAs("frames rendered", [], files(12))).toEqual([
      { count: 12, label: "frames rendered" },
    ]);
    expect(countedAs("frames rendered", [], files(3))).toEqual([]);
    expect(countedAs("files read", [], files(12, "read"))).toEqual([]);
  });

  it("draws nothing with no label", () => {
    expect(countedAs(undefined, [row("add-row", 9)], files(12))).toEqual([]);
  });
});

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
      label: undefined,
      messageId: StoreId.newMessageId(),
      sessionId,
      step,
    });
    const script = capabilityContexts(
      { chatId, partId: step, role: "chat", sessionId },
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

import { AIGatewayModel } from "@instrument-org/ai-gateway";
import { applyServedModelDetails } from "@instrument-org/ai-gateway/model-details";
import { type ModelMessage } from "ai";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { type SessionMessage } from "../schemas/session/message";
import { type StoreId } from "../schemas/store-id";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import {
  contextLimit,
  firstClearedThroughCall,
  nextToolResultClearing,
  projectedPromptTokens,
  saveClearedResults,
  toolResultsClearedThrough,
  withRecordedClearing,
} from "./tool-result-clearing";
import { workDir } from "./work-dir";
import { getWorkspaceConfig, setWorkspaceConfig } from "./workspace-config";

const messageId = (value: string) => value as StoreId.Message;
const partId = (value: string) => value as StoreId.Part;

/** A step that called `tool` once per result, each returning `output`. */
const step = (
  id: string,
  calls: { output?: unknown; tool?: string }[],
  metadata: Record<string, unknown> = {},
): SessionMessage.WithParts =>
  ({
    id: messageId(id),
    metadata: { modelId: "haiku", ...metadata },
    parts: calls.map(({ output = "out", tool = "bash" }, index) => ({
      input: { command: `${id}-${index}` },
      metadata: { id: partId(`prt_${id}_${index}`) },
      output,
      state: "output-available",
      toolCallId: `${id}-${index}`,
      type: `tool-${tool}`,
    })),
    role: "assistant",
  }) as unknown as SessionMessage.WithParts;

/** A user message, with a clearing `through` a message recorded on it. */
const user = (
  id: string,
  through?: string,
  inputsWhole?: true,
): SessionMessage.WithParts =>
  ({
    id: messageId(id),
    metadata: {},
    parts: [
      { text: "go on", type: "text" },
      ...(through === undefined
        ? []
        : [
            {
              data: {
                results: 1,
                through: messageId(through),
                ...(inputsWhole && { inputsWhole }),
              },
              metadata: { id: partId(`prt_${id}_cleared`) },
              type: "data-toolResultsCleared",
            },
          ]),
    ],
    role: "user",
  }) as unknown as SessionMessage.WithParts;

/** A step that wrote a long file, whose tool returned a long result. */
const longCall = (id: string): SessionMessage.WithParts =>
  ({
    id: messageId(id),
    metadata: { modelId: "haiku" },
    parts: [
      {
        input: { content: "c".repeat(1_500), path: `${id}.html` },
        metadata: { id: partId(`prt_${id}_0`) },
        output: "x".repeat(2_000),
        state: "output-available",
        toolCallId: `${id}-0`,
        type: "tool-write_file",
      },
    ],
    role: "assistant",
  }) as unknown as SessionMessage.WithParts;

/** The model messages `messages` are sent as: a call and its result each. */
const sent = (messages: readonly SessionMessage.WithParts[]): ModelMessage[] =>
  messages.flatMap((message): ModelMessage[] => {
    if (message.role === "user") {
      return [{ content: "go on", role: "user" }];
    }
    const calls = message.parts.flatMap((part) =>
      part.type.startsWith("tool-") && "toolCallId" in part ? [part] : [],
    );
    return [
      {
        content: calls.map((part) => ({
          input: part.input,
          toolCallId: part.toolCallId,
          toolName: part.type.slice("tool-".length),
          type: "tool-call" as const,
        })),
        role: "assistant",
      },
      {
        content: calls.map((part) => ({
          output: { type: "text" as const, value: JSON.stringify(part.output) },
          toolCallId: part.toolCallId,
          toolName: part.type.slice("tool-".length),
          type: "tool-result" as const,
        })),
        role: "tool",
      },
    ];
  });

const results = (sizes: Record<string, number[]>) =>
  Object.entries(sizes).flatMap(([id, tokens]) =>
    tokens.map((size, index) => ({
      messageId: messageId(id),
      partId: partId(`prt_${id}_${index}`),
      tokens: size,
      toolCallId: `${id}-${index}`,
      toolName: "bash",
    })),
  );

describe("nextToolResultClearing", () => {
  it("does nothing below 85% of the price step", () => {
    expect(
      nextToolResultClearing({
        stepTokens: 100_000,
        projectedTokens: 84_999,
        results: results({ a1: [30_000], a2: [30_000], a3: [1], a4: [1] }),
        through: undefined,
      }),
    ).toBeUndefined();
  });

  it("clears whole messages, oldest first, until the request is under 45% of the step", () => {
    expect(
      nextToolResultClearing({
        stepTokens: 100_000,
        projectedTokens: 90_000,
        // 45,000 has to go: a1 and a2 free 40,000, so a3 goes too, both of its results.
        results: results({
          a1: [20_000],
          a2: [20_000],
          a3: [3_000, 3_000],
          a4: [20_000],
          a5: [1],
          a6: [1],
          a7: [1],
        }),
        through: undefined,
      }),
    ).toEqual({ results: 4, through: "a3" });
  });

  it("never clears the newest three results", () => {
    expect(
      nextToolResultClearing({
        stepTokens: 100_000,
        projectedTokens: 95_000,
        results: results({ a1: [25_000], a2: [20_000], a3: [20_000, 20_000] }),
        through: undefined,
      }),
    ).toEqual({ results: 1, through: "a1" });
  });

  it("starts after the clearing in force", () => {
    expect(
      nextToolResultClearing({
        stepTokens: 100_000,
        projectedTokens: 90_000,
        results: results({
          a1: [50_000],
          a2: [25_000],
          a3: [25_000],
          a4: [1],
          a5: [1],
          a6: [1],
        }),
        through: messageId("a1"),
      }),
    ).toEqual({ results: 2, through: "a3" });
  });

  it("does nothing when clearing would free less than 20% of the step", () => {
    expect(
      nextToolResultClearing({
        stepTokens: 100_000,
        projectedTokens: 99_000,
        results: results({
          a1: [10_000],
          a2: [9_000],
          a3: [1],
          a4: [1],
          a5: [1],
        }),
        through: undefined,
      }),
    ).toBeUndefined();
  });
});

describe("projectedPromptTokens", () => {
  const tokensOf = (toolCallId: string) =>
    toolCallId.startsWith("a2") ? 500 : 50;

  it("adds the newest measured request's reply and the results of its calls", () => {
    expect(
      projectedPromptTokens({
        messages: [
          step("a1", [{}], {
            usage: {
              inputTokens: 1_000,
              outputTokenDetails: {},
              outputTokens: 10,
            },
          }),
          step("a2", [{}, {}], {
            usage: {
              inputTokens: 2_000,
              outputTokenDetails: {},
              outputTokens: 20,
            },
          }),
          user("u3"),
        ],
        modelId: "haiku",
        tokensOf,
      }),
    ).toBe(2_000 + 20 + 500 + 500);
  });

  it("says nothing on a count another model measured", () => {
    expect(
      projectedPromptTokens({
        messages: [
          step("a1", [{}], {
            modelId: "other",
            usage: {
              inputTokens: 1_000,
              outputTokenDetails: {},
              outputTokens: 10,
            },
          }),
        ],
        modelId: "haiku",
        tokensOf,
      }),
    ).toBeUndefined();
  });
});

describe("toolResultsClearedThrough", () => {
  it("reads the furthest clearing recorded", () => {
    expect(
      toolResultsClearedThrough([
        step("a1", [{}]),
        user("u2", "a1"),
        step("a3", [{}]),
        user("u4", "a3"),
        user("u5"),
      ]),
    ).toBe("a3");
    expect(toolResultsClearedThrough([step("a1", [{}])])).toBeUndefined();
  });
});

describe("firstClearedThroughCall", () => {
  const once = [step("a1", [{}, {}]), user("u2", "a1"), step("a3", [{}])];

  it("names the last call the first clearing covers, whatever cleared since", () => {
    expect(firstClearedThroughCall(once)).toBe("a1-1");
    expect(firstClearedThroughCall([...once, user("u4", "a3")])).toBe("a1-1");
    expect(firstClearedThroughCall([step("a1", [{}])])).toBeUndefined();
  });

  it("skips a clearing that ended before the window", () => {
    expect(
      firstClearedThroughCall([
        user("u2", "a1"),
        step("a3", [{}]),
        user("u4", "a3"),
      ]),
    ).toBe("a3-0");
  });
});

describe("withRecordedClearing", () => {
  const history = [
    step("a1", [{ output: "x".repeat(2_000) }, { output: "short" }]),
    step("a2", [
      { output: { state: "success" }, tool: "load_skill" },
      { output: { browserSkill: { content: "guide" } } },
    ]),
    user("u3", "a2"),
    step("a4", [{ output: "newest" }]),
  ];

  it("sends a placeholder for each long result up to the boundary and keeps every call", () => {
    const view = withRecordedClearing({
      messages: history,
      modelMessages: sent(history),
      through: messageId("a2"),
    });
    expect(view).toMatchInlineSnapshot(`
      [
        {
          "content": [
            {
              "input": {
                "command": "a1-0",
              },
              "toolCallId": "a1-0",
              "toolName": "bash",
              "type": "tool-call",
            },
            {
              "input": {
                "command": "a1-1",
              },
              "toolCallId": "a1-1",
              "toolName": "bash",
              "type": "tool-call",
            },
          ],
          "role": "assistant",
        },
        {
          "content": [
            {
              "output": {
                "type": "text",
                "value": "[This bash result (2002 characters) was cleared from context to save space. It was saved to $INSTRUMENT_WORK/.tool-output/prt_a1_0.txt: read that file if you need it again, or repeat the call if the file is missing and the call is safe to repeat.]",
              },
              "toolCallId": "a1-0",
              "toolName": "bash",
              "type": "tool-result",
            },
            {
              "output": {
                "type": "text",
                "value": ""short"",
              },
              "toolCallId": "a1-1",
              "toolName": "bash",
              "type": "tool-result",
            },
          ],
          "role": "tool",
        },
        {
          "content": [
            {
              "input": {
                "command": "a2-0",
              },
              "toolCallId": "a2-0",
              "toolName": "load_skill",
              "type": "tool-call",
            },
            {
              "input": {
                "command": "a2-1",
              },
              "toolCallId": "a2-1",
              "toolName": "bash",
              "type": "tool-call",
            },
          ],
          "role": "assistant",
        },
        {
          "content": [
            {
              "output": {
                "type": "text",
                "value": "{"state":"success"}",
              },
              "toolCallId": "a2-0",
              "toolName": "load_skill",
              "type": "tool-result",
            },
            {
              "output": {
                "type": "text",
                "value": "{"browserSkill":{"content":"guide"}}",
              },
              "toolCallId": "a2-1",
              "toolName": "bash",
              "type": "tool-result",
            },
          ],
          "role": "tool",
        },
        {
          "content": "go on",
          "role": "user",
        },
        {
          "content": [
            {
              "input": {
                "command": "a4-0",
              },
              "toolCallId": "a4-0",
              "toolName": "bash",
              "type": "tool-call",
            },
          ],
          "role": "assistant",
        },
        {
          "content": [
            {
              "output": {
                "type": "text",
                "value": ""newest"",
              },
              "toolCallId": "a4-0",
              "toolName": "bash",
              "type": "tool-result",
            },
          ],
          "role": "tool",
        },
      ]
    `);
  });

  it("assembles the same bytes on every request until the next clearing", () => {
    const later = [...history, user("u5"), step("a6", [{ output: "more" }])];
    const first = JSON.stringify(
      withRecordedClearing({
        messages: history,
        modelMessages: sent(history),
        through: toolResultsClearedThrough(history),
      }),
    );
    const again = JSON.stringify(
      withRecordedClearing({
        messages: history,
        modelMessages: sent(history),
        through: toolResultsClearedThrough(history),
      }),
    );
    const next = JSON.stringify(
      withRecordedClearing({
        messages: later,
        modelMessages: sent(later),
        through: toolResultsClearedThrough(later),
      }),
    );
    expect(again).toBe(first);
    expect(next.startsWith(first.slice(0, -1))).toBe(true);
  });

  it("clears the long strings of each call's input up to the boundary", () => {
    const written = [
      {
        ...step("a1", []),
        parts: [
          {
            input: { content: "c".repeat(1_500), path: "page.html" },
            metadata: { id: partId("prt_a1_0") },
            output: "Wrote page.html",
            state: "output-available",
            toolCallId: "a1-0",
            type: "tool-write_file",
          },
        ],
      } as unknown as SessionMessage.WithParts,
      user("u2", "a1"),
      {
        ...step("a3", []),
        parts: [
          {
            input: { content: "d".repeat(1_500), path: "page.html" },
            metadata: { id: partId("prt_a3_0") },
            output: "Wrote page.html",
            state: "output-available",
            toolCallId: "a3-0",
            type: "tool-write_file",
          },
        ],
      } as unknown as SessionMessage.WithParts,
    ];
    const inputs = withRecordedClearing({
      messages: written,
      modelMessages: sent(written),
      through: messageId("a1"),
    }).flatMap((message) =>
      message.role === "assistant" && typeof message.content !== "string"
        ? message.content.flatMap((part) =>
            part.type === "tool-call" ? [part.input] : [],
          )
        : [],
    );
    expect(inputs).toEqual([
      { content: "[1500 characters cleared from context]", path: "page.html" },
      { content: "d".repeat(1_500), path: "page.html" },
    ]);
  });

  it("sends the same bytes for clearings recorded before `inputsWhole`", () => {
    const written = [
      longCall("a1"),
      user("u2", "a1"),
      longCall("a3"),
      user("u4", "a3"),
      step("a5", [{ output: "newest" }]),
    ];
    expect(
      withRecordedClearing({
        messages: written,
        modelMessages: sent(written),
        through: toolResultsClearedThrough(written),
      })
        .map((message) => JSON.stringify(message))
        .join("\n"),
    ).toMatchInlineSnapshot(`
      "{"content":[{"input":{"content":"[1500 characters cleared from context]","path":"a1.html"},"toolCallId":"a1-0","toolName":"write_file","type":"tool-call"}],"role":"assistant"}
      {"content":[{"output":{"type":"text","value":"[This write_file result (2002 characters) was cleared from context to save space. It was saved to $INSTRUMENT_WORK/.tool-output/prt_a1_0.txt: read that file if you need it again, or repeat the call if the file is missing and the call is safe to repeat.]"},"toolCallId":"a1-0","toolName":"write_file","type":"tool-result"}],"role":"tool"}
      {"content":"go on","role":"user"}
      {"content":[{"input":{"content":"[1500 characters cleared from context]","path":"a3.html"},"toolCallId":"a3-0","toolName":"write_file","type":"tool-call"}],"role":"assistant"}
      {"content":[{"output":{"type":"text","value":"[This write_file result (2002 characters) was cleared from context to save space. It was saved to $INSTRUMENT_WORK/.tool-output/prt_a3_0.txt: read that file if you need it again, or repeat the call if the file is missing and the call is safe to repeat.]"},"toolCallId":"a3-0","toolName":"write_file","type":"tool-result"}],"role":"tool"}
      {"content":"go on","role":"user"}
      {"content":[{"input":{"command":"a5-0"},"toolCallId":"a5-0","toolName":"bash","type":"tool-call"}],"role":"assistant"}
      {"content":[{"output":{"type":"text","value":"\\"newest\\""},"toolCallId":"a5-0","toolName":"bash","type":"tool-result"}],"role":"tool"}"
    `);
  });

  it("sends inputs whole past the last clearing that cleared them", () => {
    const written = [
      longCall("a1"),
      user("u2", "a1"),
      longCall("a3"),
      user("u4", "a3", true),
    ];
    const parts = withRecordedClearing({
      messages: written,
      modelMessages: sent(written),
      through: toolResultsClearedThrough(written),
    }).flatMap((message) =>
      message.role !== "user" && typeof message.content !== "string"
        ? message.content.map((part) =>
            part.type === "tool-call"
              ? part.input
              : part.type === "tool-result" && part.output,
          )
        : [],
    );
    const placeholder = {
      type: "text",
      value: expect.stringContaining("was cleared from context"),
    };
    expect(parts).toEqual([
      { content: "[1500 characters cleared from context]", path: "a1.html" },
      placeholder,
      { content: "c".repeat(1_500), path: "a3.html" },
      placeholder,
    ]);
  });

  it("keeps a message sent with send_to_user", () => {
    const input = { message: "g".repeat(1_500) };
    const written = [
      {
        ...step("a1", []),
        parts: [
          {
            input,
            metadata: { id: partId("prt_a1_0") },
            output: { sent: true },
            state: "output-available",
            toolCallId: "a1-0",
            type: "tool-send_to_user",
          },
        ],
      } as unknown as SessionMessage.WithParts,
      user("u2", "a1"),
    ];
    const inputs = withRecordedClearing({
      messages: written,
      modelMessages: sent(written),
      through: messageId("a1"),
    }).flatMap((message) =>
      message.role === "assistant" && typeof message.content !== "string"
        ? message.content.flatMap((part) =>
            part.type === "tool-call" ? [part.input] : [],
          )
        : [],
    );
    expect(inputs).toEqual([input]);
  });

  it("keeps the command of a call that handed over an app guide", () => {
    const command = `instrument app guide crm <<'EOF'\n${"g".repeat(1_500)}\nEOF`;
    const written = [
      {
        ...step("a1", []),
        parts: [
          {
            input: { command },
            metadata: { id: partId("prt_a1_0") },
            output: { appGuides: [{ app: "crm", hash: "h" }], output: "Wrote" },
            state: "output-available",
            toolCallId: "a1-0",
            type: "tool-bash",
          },
        ],
      } as unknown as SessionMessage.WithParts,
      user("u2", "a1"),
    ];
    const inputs = withRecordedClearing({
      messages: written,
      modelMessages: sent(written),
      through: messageId("a1"),
    }).flatMap((message) =>
      message.role === "assistant" && typeof message.content !== "string"
        ? message.content.flatMap((part) =>
            part.type === "tool-call" ? [part.input] : [],
          )
        : [],
    );
    expect(inputs).toEqual([{ command }]);
  });

  it("changes nothing where no clearing is recorded", () => {
    const modelMessages = sent(history);
    expect(
      withRecordedClearing({
        messages: history,
        modelMessages,
        through: undefined,
      }),
    ).toBe(modelMessages);
  });
});

describe("saveClearedResults", () => {
  it("writes nothing through a link in the chat's work folder", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "clearing-"));
    const chatId = createMockChatConfigForDir(
      path.join(root, "work", "2026-11-30-clearing"),
    );
    const reported: unknown[] = [];
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      captureException: (error: unknown) => {
        reported.push(error);
      },
    });
    const elsewhere = path.join(root, "elsewhere");
    await fs.mkdir(elsewhere);
    await fs.mkdir(workDir(chatId), { recursive: true });
    await fs.symlink(elsewhere, path.join(workDir(chatId), ".tool-output"));
    try {
      await saveClearedResults({
        chatId,
        rendered: new Map([["a-0", { files: 0, text: "page" }]]),
        results: results({ a: [10] }),
      });
      expect(await fs.readdir(elsewhere)).toEqual([]);
      expect(reported).toEqual([expect.objectContaining({ code: "ELOOP" })]);
    } finally {
      await fs.rm(root, { force: true, recursive: true });
    }
  });
});

describe("contextLimit", () => {
  function grok(provider: string) {
    const params = { provider, providerConfigId: "pc_1" };
    return AIGatewayModel.Schema.parse({
      author: "x-ai",
      canonicalId: "grok-4.7",
      features: ["inputText", "outputText"],
      name: "Grok 4.7",
      params,
      providerId: "grok-4.7",
      providerName: "Grok",
      tags: [],
      uri: `x-ai/grok-4.7?provider=${provider}&providerConfigId=pc_1`,
    });
  }

  it("makes room before a key's served price step, and an account's at its window", () => {
    applyServedModelDetails({
      details: {
        "x-ai": {
          "grok-4.7": {
            contextLength: 500_000,
            inputs: [],
            pricing: {
              higherPriceFromPromptTokens: 200_000,
              input: 2,
              output: 6,
            },
          },
        },
      },
      detailsFor: { "grok-account": "x-ai" },
    });

    expect(contextLimit(grok("x-ai"))).toMatchObject({
      reason: "priceStep",
      tokens: 170_000,
    });
    expect(contextLimit(grok("grok-account"))).toMatchObject({
      reason: "replyReserve",
      window: 500_000,
    });
  });
});

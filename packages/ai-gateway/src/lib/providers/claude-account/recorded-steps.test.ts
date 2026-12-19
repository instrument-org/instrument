import { type LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { type RecordedStep, replayStep } from "./step-fixtures";

// Steps real Claude Code sent, recorded by record-fixtures.live.test.ts, run
// through the stream mapping offline.

function fixture(name: string): RecordedStep[] {
  return JSON.parse(
    readFileSync(
      path.join(import.meta.dirname, "fixtures", `${name}.json`),
      "utf8",
    ),
  ) as RecordedStep[];
}

/** What a step amounts to for our loop, leaving out ids and exact wording. */
function summarize(
  parts: LanguageModelV4StreamPart[],
  awaitingToolCallIds: string[],
) {
  const finish = parts.find((part) => part.type === "finish");
  const types = new Set(parts.map((part) => part.type));
  return {
    awaitingToolCalls: awaitingToolCallIds.length,
    finishReason:
      finish?.type === "finish" ? finish.finishReason.unified : undefined,
    hasInputTokens:
      finish?.type === "finish" && (finish.usage.inputTokens.total ?? 0) > 0,
    hasOutputTokens:
      finish?.type === "finish" && (finish.usage.outputTokens.total ?? 0) > 0,
    hasReasoning: types.has("reasoning-delta"),
    hasText: types.has("text-delta"),
    sources: parts.filter((part) => part.type === "source").length,
    toolCalls: parts.flatMap((part) =>
      part.type === "tool-call"
        ? [
            {
              input: JSON.parse(part.input) as unknown,
              toolName: part.toolName,
            },
          ]
        : [],
    ),
  };
}

/** Every part a block opens is closed, in order, as the AI SDK expects. */
function unbalancedBlocks(parts: LanguageModelV4StreamPart[]) {
  const open = new Set<string>();
  const problems: string[] = [];
  for (const part of parts) {
    const id = "id" in part ? part.id : undefined;
    if (id === undefined) {
      continue;
    }
    if (part.type.endsWith("-start")) {
      open.add(id);
    } else if (part.type.endsWith("-end")) {
      if (!open.delete(id)) {
        problems.push(`${part.type} without a start`);
      }
    } else if (part.type.endsWith("-delta") && !open.has(id)) {
      problems.push(`${part.type} outside its block`);
    }
  }
  return [...problems, ...[...open].map(() => "a block never closed")];
}

/** Every recorded step of a fixture, replayed in order and summarized. */
async function replayFixture(name: string) {
  const summaries = [];
  const parts: LanguageModelV4StreamPart[] = [];
  for (const step of fixture(name)) {
    const replayed = await replayStep(step);
    parts.push(...replayed.parts);
    summaries.push(summarize(replayed.parts, replayed.awaitingToolCallIds));
  }
  return { problems: unbalancedBlocks(parts), summaries };
}

describe("recorded Claude Code steps", () => {
  it("text and thinking", async () => {
    const { problems, summaries } = await replayFixture("text-and-thinking");
    expect(problems).toEqual([]);
    expect(summaries).toMatchInlineSnapshot(`
      [
        {
          "awaitingToolCalls": 0,
          "finishReason": "stop",
          "hasInputTokens": true,
          "hasOutputTokens": true,
          "hasReasoning": true,
          "hasText": true,
          "sources": 0,
          "toolCalls": [],
        },
      ]
    `);
  });

  it("a tool call, then the step after its result", async () => {
    const { problems, summaries } = await replayFixture(
      "tool-call-and-follow-up",
    );
    expect(problems).toEqual([]);
    expect(summaries).toMatchInlineSnapshot(`
      [
        {
          "awaitingToolCalls": 1,
          "finishReason": "tool-calls",
          "hasInputTokens": true,
          "hasOutputTokens": true,
          "hasReasoning": false,
          "hasText": false,
          "sources": 0,
          "toolCalls": [
            {
              "input": {
                "a": 2,
                "b": 3,
              },
              "toolName": "add",
            },
          ],
        },
        {
          "awaitingToolCalls": 0,
          "finishReason": "stop",
          "hasInputTokens": true,
          "hasOutputTokens": true,
          "hasReasoning": false,
          "hasText": true,
          "sources": 0,
          "toolCalls": [],
        },
      ]
    `);
  });

  it("two tool calls in one step", async () => {
    const { problems, summaries } = await replayFixture("parallel-tool-calls");
    expect(problems).toEqual([]);
    expect(summaries).toMatchInlineSnapshot(`
      [
        {
          "awaitingToolCalls": 2,
          "finishReason": "tool-calls",
          "hasInputTokens": true,
          "hasOutputTokens": true,
          "hasReasoning": false,
          "hasText": false,
          "sources": 0,
          "toolCalls": [
            {
              "input": {
                "a": 1,
                "b": 2,
              },
              "toolName": "add",
            },
            {
              "input": {
                "a": 3,
                "b": 4,
              },
              "toolName": "add",
            },
          ],
        },
        {
          "awaitingToolCalls": 0,
          "finishReason": "stop",
          "hasInputTokens": true,
          "hasOutputTokens": true,
          "hasReasoning": false,
          "hasText": true,
          "sources": 0,
          "toolCalls": [],
        },
      ]
    `);
  });

  it("a call to a tool Claude Code does not have stays inside one step", async () => {
    const { problems, summaries } = await replayFixture("unknown-tool-call");
    expect(problems).toEqual([]);
    expect(summaries).toMatchInlineSnapshot(`
      [
        {
          "awaitingToolCalls": 0,
          "finishReason": "stop",
          "hasInputTokens": true,
          "hasOutputTokens": true,
          "hasReasoning": true,
          "hasText": true,
          "sources": 0,
          "toolCalls": [],
        },
      ]
    `);
  });

  it("a search Claude Code runs itself stays inside one step", async () => {
    const { problems, summaries } = await replayFixture("native-web-search");
    expect(problems).toEqual([]);
    expect(summaries).toMatchInlineSnapshot(`
      [
        {
          "awaitingToolCalls": 0,
          "finishReason": "stop",
          "hasInputTokens": true,
          "hasOutputTokens": true,
          "hasReasoning": true,
          "hasText": true,
          "sources": 0,
          "toolCalls": [
            {
              "input": {
                "query": "Electron latest stable release version",
              },
              "toolName": "WebSearch",
            },
          ],
        },
      ]
    `);
  });
  it("counts a step's input once however many API messages it spans", async () => {
    // The search's own message, then the one answering its results, which
    // resends everything the first one had.
    const [step] = fixture("native-web-search");
    if (!step) {
      throw new Error("The fixture has no step.");
    }
    const { parts } = await replayStep(step);
    const finish = parts.find((part) => part.type === "finish");
    expect(finish?.type === "finish" && finish.usage).toMatchInlineSnapshot(`
      {
        "inputTokens": {
          "cacheRead": 1344,
          "cacheWrite": 821,
          "noCache": 2,
          "total": 2167,
        },
        "outputTokens": {
          "reasoning": undefined,
          "text": undefined,
          "total": 395,
        },
      }
    `);
  });

  it.each([
    { kind: "narration", shown: "text" },
    { kind: "thinking", shown: "reasoning" },
  ])("shows a signed $kind block as $shown", async ({ kind, shown }) => {
    const [step] = fixture("text-and-thinking");
    if (!step) {
      throw new Error("The fixture has no step.");
    }
    // A signature's start as Claude's are, naming the block's kind, then
    // filler where the real one is opaque.
    const signature = Buffer.concat([
      Buffer.from("080412aa070a110814180238014209", "hex"),
      Buffer.from(kind),
      Buffer.alloc(32, 7),
    ]).toString("base64");
    const signed = {
      ...step,
      messages: step.messages.flatMap((message) =>
        isBlockStop(message, 0)
          ? [
              {
                event: {
                  delta: { signature, type: "signature_delta" },
                  index: 0,
                  type: "content_block_delta",
                },
                parent_tool_use_id: null,
                type: "stream_event",
              },
              message,
            ]
          : [message],
      ),
    };
    const { parts } = await replayStep(signed);
    const end = parts.find(
      (part) => part.type === "reasoning-end" || part.type === "text-end",
    );
    expect(end?.type).toBe(`${shown}-end`);
    expect(end?.providerMetadata?.["claude-account"]?.signature).toBe(
      signature,
    );
    expect(unbalancedBlocks(parts)).toEqual([]);
  });

  it("shows a search Claude Code runs as running from its start", async () => {
    const [step] = fixture("native-web-search");
    if (!step) {
      throw new Error("The fixture has no step.");
    }
    const { parts } = await replayStep(step);
    const kinds = parts.flatMap((part) =>
      part.type === "tool-input-start" ||
      part.type === "tool-call" ||
      part.type === "tool-result" ||
      part.type === "reasoning-start"
        ? [part.type]
        : [],
    );
    expect(kinds).toEqual([
      "tool-input-start",
      "tool-call",
      "tool-result",
      "reasoning-start",
    ]);
    const ids = new Set(
      parts.flatMap((part) =>
        part.type === "tool-input-start"
          ? [part.id]
          : part.type === "tool-call" || part.type === "tool-result"
            ? [part.toolCallId]
            : [],
      ),
    );
    expect(ids.size).toBe(1);
  });

  describe("a search alongside one of our calls", () => {
    const searchId = "toolu_search";
    const ourId = "toolu_ours";
    const stream = (event: object) => ({
      event,
      parent_tool_use_id: null,
      type: "stream_event",
    });
    const call = (index: number, id: string, name: string, input: object) => [
      stream({
        content_block: { id, input: {}, name, type: "tool_use" },
        index,
        type: "content_block_start",
      }),
      stream({
        delta: {
          partial_json: JSON.stringify(input),
          type: "input_json_delta",
        },
        index,
        type: "content_block_delta",
      }),
      stream({ index, type: "content_block_stop" }),
    ];
    const step = (calls: unknown[], answer: object): RecordedStep => ({
      builtInTools: ["WebSearch"],
      messages: [
        stream({
          message: { id: "msg_1", model: "claude-haiku-5-5", usage: {} },
          type: "message_start",
        }),
        ...calls,
        stream({
          delta: { stop_reason: "tool_use" },
          type: "message_delta",
          usage: {},
        }),
        stream({ type: "message_stop" }),
        answer,
      ],
      tools: ["add"],
    });
    const search = call(0, searchId, "WebSearch", { query: "tide tables" });
    const ours = call(1, ourId, "mcp__instrument__add", { a: 1, b: 2 });
    const found = {
      message: { content: [{ tool_use_id: searchId, type: "tool_result" }] },
      tool_use_result: {
        query: "tide tables",
        results: [{ content: [{ title: "Tides", url: "https://tides.test" }] }],
      },
      type: "user",
    };

    it("holds our calls until a search before them reports", async () => {
      const { awaitingToolCallIds, parts } = await replayStep(
        step([...search, ...ours], found),
      );
      expect(
        parts.flatMap((part) =>
          part.type === "tool-result" || part.type === "finish"
            ? [part.type]
            : [],
        ),
      ).toEqual(["tool-result", "finish"]);
      expect(awaitingToolCallIds).toEqual([ourId]);
      expect(unbalancedBlocks(parts)).toEqual([]);
    });

    it("shows a search after our calls only once it reports", async () => {
      const after = [
        ...call(0, ourId, "mcp__instrument__add", { a: 1, b: 2 }),
        ...call(1, searchId, "WebSearch", { query: "tide tables" }),
      ];
      const { parts } = await replayStep(step(after, found));
      expect(parts.map((part) => part.type)).not.toContain("tool-result");
      expect(
        parts.filter((part) => part.type === "tool-input-start"),
      ).toHaveLength(1);
    });

    it("ends a search that failed as a failed call", async () => {
      const failed = {
        message: {
          content: [
            {
              content: "Search is unavailable",
              is_error: true,
              tool_use_id: searchId,
              type: "tool_result",
            },
          ],
        },
        type: "user",
      };
      const { parts } = await replayStep(step([...search, ...ours], failed));
      const result = parts.find((part) => part.type === "tool-result");
      expect(result).toMatchObject({
        isError: true,
        result: "Search is unavailable",
        toolCallId: searchId,
      });
      expect(unbalancedBlocks(parts)).toEqual([]);
    });
  });

  it("reads the window Claude Code ran the step's model in", async () => {
    const [step] = fixture("text-and-thinking");
    if (!step) {
      throw new Error("The fixture has no step.");
    }
    const withTotals = {
      ...step,
      messages: step.messages.map((message) =>
        isResult(message)
          ? {
              ...message,
              modelUsage: {
                // A helper call on another model, whose window is not this step's.
                "claude-haiku-5-5": { contextWindow: 200_000 },
                "claude-haiku-4-5-20251001": { contextWindow: 1_000_000 },
              },
            }
          : message,
      ),
    };

    expect((await replayStep(withTotals)).contextWindow).toBe(1_000_000);
    // A recorded result carries no totals, and so no window.
    expect((await replayStep(step)).contextWindow).toBeUndefined();
  });
});

function isResult(message: unknown): message is { type: "result" } {
  return (
    typeof message === "object" &&
    message !== null &&
    "type" in message &&
    message.type === "result"
  );
}

function isBlockStop(message: unknown, index: number) {
  return (
    typeof message === "object" &&
    message !== null &&
    "type" in message &&
    message.type === "stream_event" &&
    "event" in message &&
    typeof message.event === "object" &&
    message.event !== null &&
    "type" in message.event &&
    message.event.type === "content_block_stop" &&
    "index" in message.event &&
    message.event.index === index
  );
}

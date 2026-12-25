import {
  type LanguageModelV4FunctionTool,
  type LanguageModelV4Message,
} from "@ai-sdk/provider";
import { readdirSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  closeClaudeAccountSessions,
  createClaudeAccountLanguageModel,
} from "./language-model";
import { setClaudeReplayProblemReporter } from "./replay-problems";
import { type shortenedTexts } from "./replay-transcript";
import { TOOL_PREFIX } from "./session";
import { shippedClaudeCode } from "./shipped-claude-code";

// What the Claude Code the app ships sends the model for a conversation it
// was given as a transcript of ours: every message, in order, whole. The
// transcript's format is Claude Code's own and undocumented, and a release
// that skips part of one says nothing, so this is all that stands between an
// Agent SDK bump and chats that quietly lose their history. CI runs it on
// Linux and Windows, and scripts/land-checks.sh before a bump lands. It needs
// no account: Claude Code asks a server here in place of Claude's API. Run
// elsewhere it is skipped, since its first run downloads Claude Code;
// CLAUDE_ACCOUNT_LIVE=1 runs it. CLAUDE_CODE_CLI names another build.
const runs = Boolean(process.env.CI) || process.env.CLAUDE_ACCOUNT_LIVE === "1";

const BlockSchema = z.looseObject({ type: z.string() });
const RequestSchema = z.object({
  messages: z.array(
    z.object({
      content: z.union([z.string(), z.array(BlockSchema)]),
      role: z.string(),
    }),
  ),
  model: z.string(),
  system: z.unknown(),
  tools: z.array(z.looseObject({ type: z.string().optional() })).optional(),
});

/** What the model answers next, every request it was sent, and where it is. */
const api = {
  replies: [] as Record<string, unknown>[][],
  requests: [] as z.output<typeof RequestSchema>[],
  /** How many searches of its own Claude Code has asked for. */
  searches: 0,
  url: "",
};

// The provider keeps a key and an endpoint of the environment's from Claude
// Code, so they are set past it.
vi.mock("./environment", async (importOriginal) => {
  const original = await importOriginal<typeof import("./environment")>();
  return {
    ...original,
    claudeCodeEnvironment: (configDir: string | undefined) => ({
      ...original.claudeCodeEnvironment(configDir),
      ANTHROPIC_API_KEY: "none",
      ANTHROPIC_BASE_URL: api.url,
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    }),
  };
});

/** What each finished step's texts were found to be, as the app reads it. */
const checks: ReturnType<typeof shortenedTexts>[] = [];

vi.mock("./replay-transcript", async (importOriginal) => {
  const original = await importOriginal<typeof import("./replay-transcript")>();
  return {
    ...original,
    shortenedTexts: (...args: Parameters<typeof shortenedTexts>) => {
      const check = original.shortenedTexts(...args);
      checks.push(check);
      return check;
    },
  };
});

/** Claude's API, as far as one streamed reply goes. */
const server = createServer((request, response) => {
  let body = "";
  request.on("data", (chunk: Buffer) => {
    body += chunk.toString();
  });
  request.on("end", () => {
    if (new URL(request.url ?? "", "http://api").pathname !== "/v1/messages") {
      response.writeHead(404).end();
      return;
    }
    const parsed = RequestSchema.parse(JSON.parse(body));
    // Claude Code searches by asking a model of its own, beside the session.
    const searching = parsed.tools?.some((tool) =>
      tool.type?.startsWith("web_search"),
    );
    if (searching) {
      api.searches++;
    } else {
      api.requests.push(parsed);
    }
    const blocks = (searching ? undefined : api.replies.shift()) ?? [
      { text: "OK", type: "text" },
    ];
    const send = (type: string, fields: object) =>
      response.write(
        `event: ${type}\ndata: ${JSON.stringify({ type, ...fields })}\n\n`,
      );
    response.writeHead(200, { "content-type": "text/event-stream" });
    send("message_start", {
      message: {
        content: [],
        id: `msg_${api.requests.length}`,
        model: parsed.model,
        role: "assistant",
        stop_reason: null,
        stop_sequence: null,
        type: "message",
        usage: { input_tokens: 1, output_tokens: 1 },
      },
    });
    for (const [index, block] of blocks.entries()) {
      const called = block.type === "tool_use";
      send("content_block_start", {
        content_block: called
          ? { ...block, input: {} }
          : { ...block, text: "" },
        index,
      });
      send("content_block_delta", {
        delta: called
          ? {
              partial_json: JSON.stringify(block.input),
              type: "input_json_delta",
            }
          : { text: block.text, type: "text_delta" },
        index,
      });
      send("content_block_stop", { index });
    }
    send("message_delta", {
      delta: {
        stop_reason: blocks.some((block) => block.type === "tool_use")
          ? "tool_use"
          : "end_turn",
        stop_sequence: null,
      },
      usage: { output_tokens: 1 },
    });
    send("message_stop", {});
    response.end();
  });
});

let configDir = "";
let executablePath = "";
const logged: string[] = [];
const problems: string[] = [];

beforeAll(async () => {
  if (!runs) {
    return;
  }
  setClaudeReplayProblemReporter(({ data, error }) => {
    problems.push(`${error.message}: ${JSON.stringify(data)}`);
  });
  const log = (line: unknown) => {
    logged.push(String(line));
  };
  vi.spyOn(console, "info").mockImplementation(log);
  vi.spyOn(console, "warn").mockImplementation(log);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  const port = typeof address === "object" ? address?.port : undefined;
  api.url = `http://127.0.0.1:${port}`;
  configDir = await mkdtemp(join(tmpdir(), "replay-transcript-"));
  executablePath = shippedClaudeCode();
}, 300_000);

afterAll(async () => {
  await closeClaudeAccountSessions();
  server.close();
  vi.restoreAllMocks();
  if (configDir) {
    // Windows holds a file a moment after the process that had it open exits.
    await rm(configDir, { force: true, maxRetries: 10, recursive: true });
  }
});

const PICTURE =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const tools: LanguageModelV4FunctionTool[] = [
  {
    description: "Take a picture",
    inputSchema: {
      properties: { view: { type: "string" } },
      type: "object",
    },
    name: "shot",
    type: "function",
  },
];

const user = (text: string): LanguageModelV4Message => ({
  content: [{ text, type: "text" }],
  role: "user",
});
const said = (text: string): LanguageModelV4Message => ({
  content: [{ text, type: "text" }],
  role: "assistant",
});
const called = (...ids: string[]): LanguageModelV4Message => ({
  content: ids.map((toolCallId) => ({
    input: { view: toolCallId },
    toolCallId,
    toolName: "shot",
    type: "tool-call",
  })),
  role: "assistant",
});
const answered = (...ids: string[]): LanguageModelV4Message => ({
  content: ids.map((toolCallId) => ({
    output: {
      type: "content",
      value: [
        { text: `picture of ${toolCallId}`, type: "text" },
        {
          data: { data: PICTURE, type: "data" },
          mediaType: "image/png",
          type: "file",
        },
      ],
    },
    toolCallId,
    toolName: "shot",
    type: "tool-result",
  })),
  role: "tool",
});
/** A block of the model's calling the tool, as Claude Code offers it. */
const calling = (id: string) => ({
  id,
  input: { view: id },
  name: `${TOOL_PREFIX}shot`,
  type: "tool_use",
});
const signed = (signature: string) => ({
  "claude-account": { model: "claude-haiku-5-5", signature },
});

/** One step on a slot of its own, or of `sessionId`'s. */
async function step(
  prompt: LanguageModelV4Message[],
  claudeAccount: Record<string, string | string[]>,
  offered = tools,
) {
  const { stream } = await createClaudeAccountLanguageModel({
    configDir,
    executablePath,
    providerConfigId: "claude-account",
  })("claude-haiku-5-5").doStream({
    prompt,
    providerOptions: { "claude-account": claudeAccount },
    tools: offered,
  });
  for await (const part of stream) {
    if (part.type === "error") {
      throw part.error;
    }
  }
}

/** The text of every transcript in the config folder. */
function transcripts() {
  const projects = join(configDir, "projects");
  return readdirSync(projects).flatMap((name) =>
    readdirSync(join(projects, name))
      .filter((file) => file.endsWith(".jsonl"))
      .map((file) => readFileSync(join(projects, name, file), "utf8")),
  );
}

/**
 * The conversation in the last request, a line per block, without what Claude
 * Code says of its own (`system` messages).
 */
function sent() {
  const line = (block: z.output<typeof BlockSchema>): string => {
    switch (block.type) {
      case "text": {
        return String(block.text);
      }
      case "thinking": {
        return `thinking ${String(block.thinking)} (${String(block.signature)})`;
      }
      case "tool_use": {
        return `${String(block.name)} ${String(block.id)} ${JSON.stringify(block.input)}`;
      }
      case "tool_result": {
        const content = z
          .array(BlockSchema)
          .or(z.string())
          .parse(block.content);
        return `result ${String(block.tool_use_id)}: ${typeof content === "string" ? content : content.map(line).join(", ")}`;
      }
      default: {
        return JSON.stringify(block).includes(PICTURE)
          ? `[${block.type}]`
          : JSON.stringify(block);
      }
    }
  };
  return api.requests
    .at(-1)
    ?.messages.filter((message) => message.role !== "system")
    .flatMap(({ content, role }) =>
      (typeof content === "string"
        ? [{ text: content, type: "text" }]
        : content
      ).map((block) => `${role}: ${line(block)}`),
    );
}

const FIRST: LanguageModelV4Message[] = [
  { content: "You are a test.", role: "system" },
  user("The word is OTTER."),
  { content: "Keep it short.", role: "system" },
  {
    content: [
      { providerOptions: signed("c2ln"), text: "Hm.", type: "reasoning" },
      { providerOptions: signed("bmFy"), text: "Looking.", type: "text" },
      {
        input: { view: "a" },
        toolCallId: "functions.shot:0",
        toolName: "shot",
        type: "tool-call",
      },
      {
        input: { view: "b" },
        toolCallId: "stopped",
        toolName: "shot",
        type: "tool-call",
      },
    ],
    role: "assistant",
  },
  answered("functions.shot:0"),
  said("One came back."),
  {
    content: [
      { text: "Compare it.", type: "text" },
      {
        data: { data: PICTURE, type: "data" },
        mediaType: "image/png",
        type: "file",
      },
    ],
    role: "user",
  },
  said("The same."),
  user("Now two more."),
];

it.skipIf(!runs)(
  "sends the model every message of a conversation it did not write",
  { timeout: 120_000 },
  async () => {
    const prompt = [...FIRST];

    // A chat from another computer. Its reply calls two tools at once, which
    // Claude Code writes as entries of its own.
    api.replies.push([calling("toolu_1"), calling("toolu_2")]);
    await step(prompt, { sessionId: "chat" });
    const cold = sent();
    expect(cold).toMatchInlineSnapshot(`
      [
        "user: The word is OTTER.",
        "user: Keep it short.",
        "assistant: thinking Hm. (c2ln)",
        "assistant: thinking Looking. (bmFy)",
        "assistant: mcp__instrument__shot toolu_c74300f9e92a9ec83b46a4de2ccb769105b2c68f {"view":"a"}",
        "assistant: mcp__instrument__shot stopped {"view":"b"}",
        "user: result toolu_c74300f9e92a9ec83b46a4de2ccb769105b2c68f: picture of functions.shot:0, [image]",
        "user: result stopped: The call did not finish.",
        "assistant: One came back.",
        "user: Compare it.",
        "user: [image]",
        "assistant: The same.",
        "user: Now two more.",
      ]
    `);

    // The process goes while it waits on those, and another provider reads
    // their results and answers.
    await closeClaudeAccountSessions();
    prompt.push(
      called("toolu_1", "toolu_2"),
      answered("toolu_1", "toolu_2"),
      said("Both are blue."),
      user("Count."),
      // Stopped by the person.
      said("one two"),
      user("Which was the last?"),
    );
    api.replies.push([calling("toolu_3")]);
    await step(prompt, { sessionId: "chat" });
    const resumed = sent();
    expect(resumed?.slice(0, cold?.length)).toEqual(cold);
    expect(resumed?.slice(cold?.length)).toMatchInlineSnapshot(`
      [
        "assistant: mcp__instrument__shot toolu_1 {"view":"toolu_1"}",
        "assistant: mcp__instrument__shot toolu_2 {"view":"toolu_2"}",
        "user: result toolu_1: picture of toolu_1, [image]",
        "user: result toolu_2: picture of toolu_2, [image]",
        "assistant: Both are blue.",
        "user: Count.",
        "assistant: one two",
        "user: Which was the last?",
      ]
    `);

    // A task started by that step, carrying the step and its call's result.
    // Claude Code writes the step's input a moment after it takes it, which a
    // model's reply outlasts.
    await vi.waitFor(() => {
      expect(transcripts().some((text) => text.includes("Which was"))).toBe(
        true,
      );
    });
    await step(
      [
        ...prompt,
        called("toolu_3"),
        answered("toolu_3"),
        said("Handing off."),
        user("You are the task."),
      ],
      { parentSessionId: "chat", sessionId: "task" },
    );
    const forked = sent();
    expect(forked?.slice(0, resumed?.length)).toEqual(resumed);
    expect(forked?.slice(resumed?.length)).toMatchInlineSnapshot(`
      [
        "assistant: mcp__instrument__shot toolu_3 {"view":"toolu_3"}",
        "user: result toolu_3: picture of toolu_3, [image]",
        "assistant: Handing off.",
        "user: You are the task.",
      ]
    `);

    // A title, which keeps no transcript.
    await step([...FIRST, said("Bye."), user("Name this chat.")], {}, []);
    expect(sent()?.slice(-3)).toMatchInlineSnapshot(`
      [
        "user: Now two more.",
        "assistant: Bye.",
        "user: Name this chat.",
      ]
    `);

    expect(
      logged
        .filter((line) => line.startsWith("[claude-account]"))
        .map((line) => line.replace(/session \S+/, "session")),
    ).toMatchInlineSnapshot(`
      [
        "[claude-account] session cold start (no-record), native replay of 8 messages: no live process and no resume record",
        "[claude-account] session resumed its Claude Code transcript at its last finished step, replaying 5 messages after it",
        "[claude-account] session forked its parent's Claude Code transcript",
      ]
    `);

    // What the app watches for on a person's computer raises no false alarm.
    expect(problems).toEqual([]);

    // The transcripts written for a step go with it: what is left is the
    // chat's and the task's.
    await closeClaudeAccountSessions();
    await vi.waitFor(() => {
      expect(transcripts()).toHaveLength(2);
    });
  },
);

// Claude Code words a message it takes mid-turn itself, and drops one it
// reads too late for the step, so a release that changes either shows here.
it.skipIf(!runs)(
  "tells the model of words typed while a tool waited as the user's, in the same turn, and keeps them on a resume",
  { timeout: 120_000 },
  async () => {
    /** Every block of the last request that holds `text`, its role first. */
    const holding = (text: string) =>
      api.requests
        .at(-1)
        ?.messages.flatMap(({ content, role }) =>
          (typeof content === "string"
            ? [{ text: content, type: "text" }]
            : content
          ).flatMap((block) =>
            typeof block.text === "string" && block.text.includes(text)
              ? [{ role, text: block.text }]
              : [],
          ),
        ) ?? [];
    const typed: LanguageModelV4Message = {
      content: [
        {
          providerOptions: { instrument: { fromPerson: true } },
          text: "Yes, take it.",
          type: "text",
        },
      ],
      role: "user",
    };
    const note = user("A note of the app's.");
    const prompt = [
      { content: "You are a test.", role: "system" } as const,
      user("Ask me first."),
    ];
    const before = api.requests.length;
    api.replies.push(
      [calling("toolu_ask")],
      [{ text: "Taken.", type: "text" }],
    );
    await step(prompt, { sessionId: "card" });
    prompt.push(called("toolu_ask"), answered("toolu_ask"), typed, note);
    await step(prompt, { sessionId: "card" });

    expect(api.requests.length - before).toBe(2);
    const heard = holding("Yes, take it.");
    expect(heard).toHaveLength(1);
    expect(heard[0]?.text).toContain(
      "The user sent a new message while you were working:\nYes, take it.",
    );
    expect(heard[0]?.text).not.toContain("hook additional context: Yes");
    expect(holding("A note of the app's.")[0]?.text).toContain(
      "PostToolBatch hook additional context: A note of the app's.",
    );

    // The resume below removes the transcript these read.
    await Promise.all(checks);
    await closeClaudeAccountSessions();
    prompt.push(said("Taken."), user("Thanks."));
    await step(prompt, { sessionId: "card" });
    expect(holding("Yes, take it.")).toHaveLength(1);
    expect(holding("Thanks.")).toHaveLength(1);
  },
);

it.skipIf(!runs)(
  "searches while our loop runs a call made before it, and keeps each result with its call",
  { timeout: 120_000 },
  async () => {
    const asks = {
      builtInTools: ["WebSearch"],
      sessionId: "searches",
      startsTogether: ["shot"],
    };
    const prompt = [
      { content: "You are a test.", role: "system" },
      user("Take one and look it up."),
    ] satisfies LanguageModelV4Message[];
    api.replies.push([
      calling("toolu_slow"),
      {
        id: "toolu_search",
        input: { query: "otters" },
        name: "WebSearch",
        type: "tool_use",
      },
    ]);
    await step(prompt, asks);

    // Our loop has not answered its call, and the search is already back.
    await vi.waitFor(
      () => {
        expect(api.searches).toBe(1);
        expect(
          transcripts().some((text) =>
            text.includes(`"tool_use_id":"toolu_search"`),
          ),
        ).toBe(true);
      },
      { timeout: 10_000 },
    );
    prompt.push(called("toolu_slow"), answered("toolu_slow"));
    api.replies.push([calling("toolu_next")]);
    await step(prompt, asks);
    /** The conversation as sent, each result cut to its call. */
    const calls = () => sent()?.map((line) => line.split(/[:{]/, 2).join(":"));
    const live = calls();
    expect(live).toMatchInlineSnapshot(`
      [
        "user: Take one and look it up.",
        "assistant: mcp__instrument__shot toolu_slow ",
        "assistant: WebSearch toolu_search ",
        "user: result toolu_search",
        "user: result toolu_slow",
      ]
    `);

    // A task started by that step goes on from the results it read.
    await vi.waitFor(() => {
      expect(
        transcripts().some((text) =>
          text.includes(`"tool_use_id":"toolu_slow"`),
        ),
      ).toBe(true);
    });
    await step([...prompt, user("You are the task.")], {
      ...asks,
      parentSessionId: "searches",
      sessionId: "searches-task",
    });
    expect(calls()?.slice(0, live?.length)).toEqual(live);

    // The chat goes on in a new process, from the transcript the last left.
    await closeClaudeAccountSessions();
    await step([...prompt, called("toolu_next"), answered("toolu_next")], asks);
    expect(calls()?.slice(0, live?.length)).toEqual(live);
  },
);

// Claude Code swaps a hook's text past a length of its choosing for the
// path of a file and the first 2 KB, which reads as the whole note.
it.skipIf(!runs)(
  "gives the model every word of long notes beside a tool's results, in order, in the same turn",
  { timeout: 120_000 },
  async () => {
    /** Numbered lines, so one lost or out of place shows. */
    const lines = (name: string, count: number) =>
      Array.from(
        { length: count },
        (_, index) => `${name} line ${index}: ${"x".repeat(60)}`,
      );
    const notes = [
      lines("first", 45),
      lines("second", 45),
      lines("third", 45),
      lines("long", 400),
      lines("last", 2),
    ];
    const prompt = [
      { content: "You are a test.", role: "system" } as const,
      user("Start the tasks."),
    ];
    const before = api.requests.length;
    api.replies.push([calling("toolu_notes")], [{ text: "Ok.", type: "text" }]);
    await step(prompt, { sessionId: "notes" });
    prompt.push(
      called("toolu_notes"),
      answered("toolu_notes"),
      ...notes.map((note) => user(note.join("\n"))),
    );
    await step(prompt, { sessionId: "notes" });

    expect(api.requests.length - before).toBe(2);
    const read = JSON.stringify(api.requests.at(-1)?.messages).replaceAll(
      String.raw`\n`,
      " ",
    );
    expect(read.match(/\w+ line \d+: x{60}/g)).toEqual(notes.flat());
  },
);

// Claude Code swaps or cuts what is too long for the route it came by, and
// says nothing of it, so each route carries more here than the app sends.
it.skipIf(!runs)(
  "gives the model long instructions, tools, messages, results and history whole",
  { timeout: 120_000 },
  async () => {
    const lines = (name: string, count: number) =>
      Array.from(
        { length: count },
        (_, index) => `${name} line ${index}: ${"x".repeat(60)}`,
      ).join("\n");
    /** How many of each text's lines the last request holds. */
    const held = () => {
      const counts: Record<string, number> = {};
      const request = JSON.stringify(api.requests.at(-1));
      for (const line of new Set(request.match(/[a-z]+ line \d+: x{60}/g))) {
        const name = line.replace(
          /^n(?=instructions|description|typed|one|two)/,
          "",
        );
        const key = name.slice(0, name.indexOf(" "));
        counts[key] = (counts[key] ?? 0) + 1;
      }
      return counts;
    };
    const whole = {
      description: 300,
      instructions: 2000,
      one: 2500,
      two: 2500,
      typed: 5000,
    };
    const result = (toolCallId: string, name: "one" | "two") => ({
      output: { type: "text" as const, value: lines(name, whole[name]) },
      toolCallId,
      toolName: "shot",
      type: "tool-result" as const,
    });
    const offered = tools.map((tool) => ({
      ...tool,
      description: lines("description", whole.description),
    }));
    const prompt: LanguageModelV4Message[] = [
      { content: lines("instructions", whole.instructions), role: "system" },
      user(lines("typed", whole.typed)),
    ];
    api.replies.push([calling("toolu_one"), calling("toolu_two")]);
    await step(prompt, { sessionId: "long" }, offered);
    prompt.push(called("toolu_one", "toolu_two"), {
      content: [result("toolu_one", "one"), result("toolu_two", "two")],
      role: "tool",
    });
    await step(prompt, { sessionId: "long" }, offered);
    expect(held()).toEqual(whole);

    // The same conversation in a process that saw none of it.
    prompt.push(said("OK"), user("Go on."));
    await step(prompt, { sessionId: "long-elsewhere" }, offered);
    expect(held()).toEqual(whole);
  },
);

// Runs last, over the steps of every test above, whose notes, results, typed
// words and resumes all arrive whole.
it.skipIf(!runs)(
  "reports a text Claude Code swapped, and none it gave the model whole",
  { timeout: 120_000 },
  async () => {
    const before = await Promise.all(checks);
    expect(before.length).toBeGreaterThan(8);
    expect(before.filter((found) => found?.length !== 0)).toEqual([]);

    const prompt: LanguageModelV4Message[] = [
      { content: "You are a test.", role: "system" },
      user("Look."),
    ];
    api.replies.push([calling("toolu_short"), calling("toolu_over")]);
    await step(prompt, { sessionId: "over" });
    const result = (toolCallId: string, value: string) => ({
      output: { type: "text" as const, value },
      toolCallId,
      toolName: "shot",
      type: "tool-result" as const,
    });
    prompt.push(called("toolu_short", "toolu_over"), {
      content: [
        // Half of a character, which some releases write as another.
        result("toolu_short", "cut \uD83D here"),
        // More than it lets any tool ask for.
        result("toolu_over", "over ".repeat(104_000)),
      ],
      role: "tool",
    });
    await step(prompt, { sessionId: "over" });

    expect(await checks.at(-1)).toEqual([
      { as: "result", text: expect.stringMatching(/^over over/) },
    ]);
    await vi.waitFor(() => {
      expect(problems.at(-1)).toContain(
        "Claude Code shortened or left out text it was given in a step",
      );
    });
  },
);

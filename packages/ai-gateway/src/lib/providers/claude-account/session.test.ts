import {
  type LanguageModelV4Message,
  type LanguageModelV4ToolResultPart,
} from "@ai-sdk/provider";
import {
  type HookCallbackMatcher,
  type HookEvent,
  type HookInput,
  type Options,
  type SDKMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { type McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { transientPrintsOf } from "./continuation";
import { ClaudeCodeSession, loadAgentSdk } from "./session";

/** What the fake Claude Code below was started with, and what it was sent. */
const cli = vi.hoisted(() => ({
  /** What PostToolBatch hooks added beside the results, as the model reads it. */
  besideResults: [] as string[],
  inputs: [] as unknown[],
  /** Whether it was told to stop its turn. */
  interrupted: false,
  /** Called once a PostToolBatch hook has answered. */
  onHooksRun: undefined as (() => void) | undefined,
  options: undefined as Options | undefined,
  output: [] as unknown[],
  wake: undefined as (() => void) | undefined,
}));

/**
 * Claude Code, as far as a step ending on tool results goes: it reports what
 * it is given on `output` and reads its input from the prompt.
 */
vi.mock("@anthropic-ai/claude-agent-sdk", () => ({
  query: ({
    options,
    prompt,
  }: {
    options: Options;
    prompt: AsyncIterable<unknown>;
  }) => {
    cli.options = options;
    cli.besideResults = [];
    cli.inputs = [];
    cli.interrupted = false;
    cli.onHooksRun = undefined;
    cli.output = [];
    void (async () => {
      for await (const input of prompt) {
        cli.inputs.push(input);
      }
    })();
    return {
      close: () => {},
      interrupt: () => {
        cli.interrupted = true;
        return Promise.resolve();
      },
      async *[Symbol.asyncIterator]() {
        while (true) {
          const next = cli.output.shift();
          if (next !== undefined) {
            yield next;
            continue;
          }
          await new Promise<void>((resolve) => {
            cli.wake = resolve;
          });
        }
      },
    };
  },
}));

beforeAll(async () => {
  await loadAgentSdk();
});

/** Reports `message`, which carries only the fields the session reads. */
function emit(message: { type: SDKMessage["type"] } & Record<string, unknown>) {
  cli.output.push(message);
  cli.wake?.();
}

/** Runs the hooks registered for `event`, as Claude Code runs them. */
async function runHooks(event: HookEvent, input: HookInput) {
  const matchers: HookCallbackMatcher[] = cli.options?.hooks?.[event] ?? [];
  const outputs = await Promise.all(
    matchers.flatMap((matcher) =>
      matcher.hooks.map((hook) =>
        hook(input, undefined, { signal: new AbortController().signal }),
      ),
    ),
  );
  for (const output of outputs) {
    if ("hookSpecificOutput" in output) {
      const added = output.hookSpecificOutput;
      if (added && "additionalContext" in added && added.additionalContext) {
        cli.besideResults.push(added.additionalContext);
      }
    }
  }
  return outputs.some((output) => "continue" in output && !output.continue);
}

/**
 * Claude Code's MCP call for `toolUseId` and what follows its result. As
 * probed against Claude Code 2.1.304: a result that succeeded runs
 * PostToolUse, a failed one PostToolUseFailure, whose `continue: false` is
 * not heeded, and then PostToolBatch runs for the step. A hook that stops
 * continuation ends the turn on the results; otherwise the model is asked.
 */
async function pendingCall(session: ClaudeCodeSession, toolUseId: string) {
  const server = Reflect.get(
    cli.options?.mcpServers?.instrument ?? {},
    "instance",
  ) as McpServer; // The SDK's config type leaves the instance untyped.
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "claude-code", version: "1.0.0" });
  await client.connect(clientSide);
  const base = {
    cwd: "/",
    session_id: session.key,
    tool_input: {},
    tool_name: "mcp__instrument__bash",
    tool_use_id: toolUseId,
    transcript_path: "",
  };
  const done = (async () => {
    const result = await client.callTool({
      _meta: { "claudecode/toolUseId": toolUseId },
      arguments: {},
      name: "bash",
    });
    let ended = false;
    if (result.isError === true) {
      await runHooks("PostToolUseFailure", {
        ...base,
        error: "failed",
        hook_event_name: "PostToolUseFailure",
      });
    } else {
      ended = await runHooks("PostToolUse", {
        ...base,
        hook_event_name: "PostToolUse",
        tool_response: result.content,
      });
    }
    const batchEnded = await runHooks("PostToolBatch", {
      ...base,
      hook_event_name: "PostToolBatch",
      tool_calls: [{ ...base, tool_response: result.content }],
    });
    cli.onHooksRun?.();
    emit(
      ended || batchEnded
        ? { is_error: false, num_turns: 1, subtype: "success", type: "result" }
        : { message: { content: [] }, type: "assistant" },
    );
  })();
  return { done };
}

function bashSession({ isBranch = false } = {}) {
  return new ClaudeCodeSession(
    "chat",
    {
      builtInTools: [],
      configDir: undefined,
      effort: undefined,
      executablePath: "claude",
      modelId: "claude-haiku-5.5",
      systemPrompt: "",
      tools: [
        {
          description: "Run a command",
          inputSchema: { type: "object" },
          name: "bash",
          type: "function",
        },
      ],
    },
    () => {},
    undefined,
    isBranch,
  );
}

it.each([
  { output: { type: "error-text", value: "The user stopped this." } },
  { output: { type: "text", value: "done" } },
] satisfies Pick<LanguageModelV4ToolResultPart, "output">[])(
  "says text that came in after a $output.type result beside it and goes on with the turn",
  async ({ output }) => {
    const session = bashSession();
    session.beginStep(["first", "note"]);
    const call = await pendingCall(session, "toolu_1");
    await session.continueWith({
      followedBy: [
        { content: [{ text: "keep going", type: "text" }], role: "user" },
      ],
      kind: "tool-results",
      results: [
        {
          output,
          toolCallId: "toolu_1",
          toolName: "bash",
          type: "tool-result",
        },
      ],
    });
    await call.done;
    expect(cli.besideResults).toEqual(["keep going"]);
    expect(cli.inputs).toEqual([]);
    expect(cli.output).toMatchObject([{ type: "assistant" }]);
    expect(session.seenAtForkPoint).toEqual(["first"]);
    session.close();
  },
);

it("sends the person's words as their message before the results' hook is answered, and notes through the hook", async () => {
  const session = bashSession();
  session.beginStep(["first", "yes"]);
  const call = await pendingCall(session, "toolu_1");
  const heardByHookEnd: unknown[] = [];
  cli.onHooksRun = () => heardByHookEnd.push(...cli.inputs);
  await session.continueWith({
    followedBy: [
      {
        content: [
          {
            providerOptions: { instrument: { fromPerson: true } },
            text: "yes, take it",
            type: "text",
          },
        ],
        role: "user",
      },
      {
        content: [{ text: "the time is late", type: "text" }],
        providerOptions: { instrument: { transient: true } },
        role: "user",
      },
    ],
    kind: "tool-results",
    results: [
      {
        output: { type: "text", value: "done" },
        toolCallId: "toolu_1",
        toolName: "bash",
        type: "tool-result",
      },
    ],
  });
  await call.done;
  expect(cli.besideResults).toEqual(["the time is late"]);
  expect(heardByHookEnd).toMatchObject([
    {
      client_composed: true,
      message: {
        content: [{ text: "yes, take it", type: "text" }],
        role: "user",
      },
      type: "user",
    },
  ]);
  // The turn goes on, and a branch forked at the results is sent the words again.
  expect(cli.output).toMatchObject([{ type: "assistant" }]);
  expect(session.seenAtForkPoint).toEqual(["first"]);
  session.close();
});

it("gives each hook whole notes it can return, and cuts only a note too long for one", async () => {
  const session = bashSession();
  const call = await pendingCall(session, "toolu_1");
  const long = `${"d".repeat(9000)}\n${"e".repeat(9000)}`;
  const notes = ["a".repeat(4000), "b".repeat(4000), "c".repeat(4000), long];
  await session.continueWith({
    followedBy: notes.map((text) => ({
      content: [{ text, type: "text" }],
      role: "user",
    })),
    kind: "tool-results",
    results: [
      {
        output: { type: "text", value: "done" },
        toolCallId: "toolu_1",
        toolName: "bash",
        type: "tool-result",
      },
    ],
  });
  await call.done;
  expect(cli.besideResults).toEqual([
    `${notes[0]}\n\n${notes[1]}`,
    notes[2],
    `${"d".repeat(9000)}\n`,
    "e".repeat(9000),
  ]);
  expect(cli.output).toMatchObject([{ type: "assistant" }]);
  session.close();
});

it("ends the turn on the results and sends a message with a file after them as its own turn", async () => {
  const session = bashSession();
  const call = await pendingCall(session, "toolu_1");
  const continued = session.continueWith({
    followedBy: [
      {
        content: [
          { text: "this one", type: "text" },
          {
            data: { data: "aGk=", type: "data" },
            mediaType: "image/png",
            type: "file",
          },
        ],
        role: "user",
      },
    ],
    kind: "tool-results",
    results: [
      {
        output: { type: "text", value: "done" },
        toolCallId: "toolu_1",
        toolName: "bash",
        type: "tool-result",
      },
    ],
  });
  await call.done;
  await continued;
  expect(cli.besideResults).toEqual([]);
  await vi.waitFor(() => expect(cli.inputs).toHaveLength(1));
  expect(cli.inputs).toMatchObject([
    {
      message: {
        content: [{ text: "this one", type: "text" }, { type: "image" }],
        role: "user",
      },
      type: "user",
    },
  ]);
  session.close();
});

it("stops the turn of a session closed while Claude Code waits on our tools", () => {
  const session = bashSession();
  session.beginStep([]);
  session.awaitingToolCallIds = ["toolu_1"];
  session.endStep();

  session.close();

  expect(cli.interrupted).toBe(true);
});

it("remembers the notes it was given since its turn began", () => {
  const session = new ClaudeCodeSession(
    "chat",
    {
      builtInTools: [],
      configDir: undefined,
      effort: undefined,
      executablePath: "claude",
      modelId: "claude-haiku-5.5",
      systemPrompt: "",
      tools: [],
    },
    () => {},
  );
  const note = (text: string): LanguageModelV4Message => ({
    content: [{ text, type: "text" }],
    providerOptions: { instrument: { transient: true } },
    role: "user",
  });
  const said: LanguageModelV4Message = {
    content: [{ text: "hi", type: "text" }],
    role: "user",
  };
  session.noteGiven([said, note("budget")], { newTurn: true });
  session.noteGiven([note("rollover")], { newTurn: false });
  expect(session.notesGiven).toEqual(
    new Set(transientPrintsOf([note("budget"), note("rollover")])),
  );
  session.noteGiven([said, note("budget, later")], { newTurn: true });
  expect(session.notesGiven).toEqual(
    new Set(transientPrintsOf([note("budget, later")])),
  );
  session.close();
});

describe("how long a process stays up", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const MINUTE = 60_000;

  it.each([
    { isBranch: true, minutes: 2, whose: "a branch" },
    { isBranch: false, minutes: 30, whose: "a session of its own" },
  ])("is $minutes idle minutes for $whose", ({ isBranch, minutes }) => {
    const session = bashSession({ isBranch });
    session.beginStep([]);
    session.endStep();
    vi.advanceTimersByTime(minutes * MINUTE - 1);
    expect(session.closed).toBe(false);
    vi.advanceTimersByTime(1);
    expect(session.closed).toBe(true);
  });

  it("does not count a branch's own long step or a slow tool as idle", () => {
    const session = bashSession({ isBranch: true });
    session.beginStep([]);
    vi.advanceTimersByTime(20 * MINUTE);
    expect(session.closed).toBe(false);
    session.awaitingToolCallIds = ["toolu_1"];
    session.endStep();
    vi.advanceTimersByTime(60 * MINUTE);
    expect(session.closed).toBe(false);
    session.close();
  });
});

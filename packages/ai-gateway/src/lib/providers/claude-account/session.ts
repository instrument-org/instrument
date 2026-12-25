import {
  type LanguageModelV4FunctionTool,
  type LanguageModelV4Message,
} from "@ai-sdk/provider";
import type {
  EffortLevel,
  Query,
  SDKMessage,
  SDKRateLimitInfo,
  SDKUserMessage,
  SyncHookJSONOutput,
} from "@anthropic-ai/claude-agent-sdk";
import { type ContentBlockParam } from "@anthropic-ai/sdk/resources/messages";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  CallToolRequestSchema,
  type CallToolResult,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { endTurnOnResults, type MessageSource } from "./cli-messages";
import {
  type Continuation,
  isFromPerson,
  isTransient,
  transientPrintsOf,
} from "./continuation";
import { claudeCodeEnvironment } from "./environment";
import { toolResultToMCP, turnContent } from "./prompt";
import { type GivenText } from "./replay-transcript";
import { SESSION_CWD } from "./resume-record";

/** The MCP server name our tools are served under, and so their prefix. */
const SERVER_NAME = "instrument";
export const TOOL_PREFIX = `mcp__${SERVER_NAME}__`;

/** The meta key the CLI stamps each MCP call with, naming its tool_use block. */
const TOOL_USE_ID_META = "claudecode/toolUseId";

/**
 * What the model reads where a turn ends on tool results, as Claude Code
 * notes it beside them: `PostToolBatch hook stopped continuation: <this>`.
 * The message it promises comes right after the results. Models read a hook
 * that stops as told to stop, so it says the job goes on.
 */
const END_TURN_REASON =
  "The job is not over. A message follows these results; read it with them and carry on.";

/**
 * The longest text a hook can return, in characters. In place of a longer
 * one, Claude Code gives the model a file's path and the first 2 KB.
 */
const HOOK_TEXT_MAX = 10_000;

/**
 * How many hooks run once a step's tools are answered, each able to return
 * that much. Notes too long for them all go in as a turn of their own.
 */
const NOTE_HOOKS = 12;

/**
 * The Agent SDK's `query`, loaded the first time a session starts rather
 * than with the gateway, which the workspace's host loads as it starts: the
 * host's start is held to a budget, and the first turn waits on it.
 */
let query: typeof import("@anthropic-ai/claude-agent-sdk").query | undefined;

/** Loads the Agent SDK, which a session needs before it is made. */
export async function loadAgentSdk() {
  ({ query } = await import("@anthropic-ai/claude-agent-sdk"));
}

/**
 * A session nobody has asked for in this long is closed, ending its process,
 * and so is one whose step is still going after it. The next request resumes
 * its transcript in a new process, which reads the same prompt cache and
 * starts its reply about half a second later.
 */
const IDLE_MS = 30 * 60 * 1000;

/**
 * The same for a branch between its steps. One is seldom asked for again once
 * its work is done, many finish at once, and each process takes about 150 MB.
 */
const BRANCH_IDLE_MS = 2 * 60 * 1000;

/**
 * How long a session waiting on our tools is kept: long enough for a slow
 * tool, short enough that one our loop gave up on does not live forever.
 */
const AWAITING_TOOLS_MS = 3 * 60 * 60 * 1000;

export interface SessionShape {
  /**
   * Claude Code's own tools this process may run itself, such as WebSearch,
   * which runs on Anthropic's side. Every other built-in stays off.
   */
  builtInTools: string[];
  /** The CLI's config folder, holding the sign-in it uses, when not its default. */
  configDir: string | undefined;
  effort: EffortLevel | undefined;
  /** Claude Code's fast mode, which each step switches in place. */
  fast?: boolean;
  executablePath: string;
  modelId: string;
  /**
   * Our tools, by name, whose calls Claude Code may start beside others. None
   * when left out, and then a search of its own waits out each call of ours
   * the reply made before it.
   */
  startsTogether?: string[];
  systemPrompt: string;
  tools: LanguageModelV4FunctionTool[];
}

/**
 * One long-lived CLI process answering one of our agent sessions, step by
 * step. Our loop still runs every tool: a call the model makes is answered
 * over MCP only when our next request arrives carrying its result.
 */
export class ClaudeCodeSession implements MessageSource {
  /** Tool calls from the last step, waiting on our loop to run them. */
  awaitingToolCallIds: string[] = [];
  busy = false;
  readonly messages: AsyncIterator<SDKMessage, void>;
  /** The built-in tools this process runs itself, which our loop never sees. */
  readonly builtInTools: ReadonlySet<string>;
  /** Our tools, by their own names, which the process lists under its MCP prefix. */
  readonly toolNames: ReadonlySet<string>;
  /**
   * The context window Claude Code said it ran this step's model in, which
   * only the result ending a turn reports.
   */
  contextWindow: number | undefined;
  effort: EffortLevel | undefined;
  /** What the result ending this process's last turn said of fast mode. */
  fastMode: undefined | { disabledReason: string | undefined; state: string };
  fast: boolean;
  modelId: string;
  /** The plan's usage as the CLI last reported it, which it does not repeat every turn. */
  rateLimit: SDKRateLimitInfo | undefined;
  /**
   * A fingerprint of each message of ours this process has been given, in
   * order; its own reply to the last one is what comes next.
   */
  seen: string[] = [];
  /**
   * A fingerprint of each transient note this process has been given since
   * it began its current turn, which a step in the same turn does not send
   * again.
   */
  notesGiven = new Set<string>();
  /**
   * Whether the process has reported anything of a reply in its current
   * step: an assistant entry, one reporting a failure of Claude's API
   * included, or a part of one as it streams.
   */
  replied = false;
  /** Whether `close` ended this process, rather than it ending by itself. */
  closed = false;
  /** Each text this process has been given in its current step. */
  given: GivenText[] = [];
  /**
   * The fingerprints of what this step's transcript holds at `forkPoint`,
   * when that is less than `seen`: messages said beside tool results go in
   * after the last result Claude Code reports, which is where a branch forks.
   */
  seenAtForkPoint: string[] | undefined;
  /**
   * Whether Claude Code ends its turn once the tool calls it waits on are
   * answered, instead of asking the model about their results. Set while a
   * message that came in after those results waits to go in as the next turn.
   */
  private endTurnAfterTools = false;
  /**
   * Text that came in after the tool results Claude Code waits on, said
   * beside them once they are all answered, in the same turn: the app's
   * notes, a piece for each hook to take, and each message the person sent.
   */
  private besideTools:
    | undefined
    | { notes: string[]; said: ContentBlockParam[][] };
  private idleTimer: NodeJS.Timeout | undefined;
  private readonly input = new Pushable<SDKUserMessage>();
  private readonly query: Query;
  private readonly results = new Map<string, Deferred<CallToolResult>>();
  private readonly stderrTail: string[] = [];
  private readonly exit = new Deferred<void>();

  /**
   * The transcript entry that ends this step's input, before the reply: the
   * message we sent, or the last tool result Claude Code reported taking.
   */
  forkPoint: string | undefined;

  /**
   * The transcript entry this step's reply ends on so far: the last of the
   * assistant entries Claude Code reported, which a later resume cuts the
   * transcript back to.
   */
  leaf: string | undefined;

  /**
   * @param transcript The Claude Code session this process writes, under
   * its own id, and how it begins: new, or forked from a transcript at one
   * of its entries (its own slot's last finished step, or the step a branch
   * left its parent at). An aside reads its session's transcript and
   * writes none. None for any other one-off, which nothing continues and so
   * keeps no transcript.
   * @param isBranch Whether it belongs to a session branched off another, as
   * a task's is off its chat's.
   */
  constructor(
    readonly key: string,
    shape: SessionShape,
    private readonly onClose: () => void,
    readonly transcript?: {
      claudeSessionId: string;
      start: TranscriptStart;
    },
    private readonly isBranch = false,
  ) {
    this.builtInTools = new Set(shape.builtInTools);
    this.toolNames = new Set(shape.tools.map((tool) => tool.name));
    this.effort = shape.effort;
    this.fast = shape.fast ?? false;
    this.modelId = shape.modelId;
    const env = claudeCodeEnvironment(shape.configDir);
    if (!query) {
      throw new Error("A session was made before `loadAgentSdk` finished");
    }
    this.query = query({
      options: {
        allowedTools: [`mcp__${SERVER_NAME}`, ...shape.builtInTools],
        cwd: SESSION_CWD,
        effort: shape.effort,
        env,
        // PostToolBatch runs once every call of the step has its result,
        // failed ones included. PostToolUse runs only for a result that
        // succeeded, and PostToolUseFailure, which runs for the rest, cannot
        // end the turn.
        hooks: {
          PostToolBatch: [
            {
              hooks: Array.from(
                { length: NOTE_HOOKS },
                () => () => this.afterTools(),
              ),
            },
          ],
        },
        includePartialMessages: true,
        mcpServers: {
          [SERVER_NAME]: {
            instance: this.mcpServer(shape),
            name: SERVER_NAME,
            type: "sdk",
          },
        },
        model: shape.modelId,
        pathToClaudeCodeExecutable: shape.executablePath,
        // Every tool the session may call is in `allowedTools`, and nothing
        // answers a permission prompt, so anything else is refused outright.
        // Left out, the CLI picks its own default, which can be `auto`: a
        // classifier model judging each call on the user's account.
        permissionMode: "dontAsk",
        // Ours is the record, but the CLI's own transcript, kept in the
        // config folder Instrument signs it in through, is what lets a later
        // request resume this session with its tool calls and images intact
        // instead of replaying ours into a new one as text.
        ...transcriptOptions(transcript),
        settingSources: [],
        settings: {
          disableClaudeAiConnectors: true,
          // Left out when off: naming it opts this process in.
          ...(shape.fast && { fastMode: true }),
        },
        // On the command line, which every copy back to OLDEST_CLAUDE_CODE
        // reads; on stdin needs 2.1.327. The settings hold nothing secret.
        settingsDelivery: "argv",
        // Spawned here, as the SDK would, so that `exited` can say when the
        // process is gone.
        spawnClaudeCodeProcess: (spawned) => {
          const child = spawn(spawned.command, spawned.args, {
            cwd: spawned.cwd,
            env: spawned.env,
            signal: spawned.signal,
            stdio: ["pipe", "pipe", "pipe"],
            windowsHide: true,
          });
          child.stderr.setEncoding("utf8");
          child.stderr.on("data", (data: string) => {
            this.stderrTail.push(data);
            this.stderrTail.splice(0, this.stderrTail.length - 20);
          });
          child.once("close", () => this.exit.resolve());
          child.once("error", () => this.exit.resolve());
          return child;
        },
        strictMcpConfig: true,
        // Claude Code streams a thinking block with its text left out unless
        // asked for a summary, which is what shows as the model's reasoning.
        thinking: { display: "summarized", type: "adaptive" },
        // A call to one of our tools by its own name, as our prompts write
        // it, reaches the same tool as its prefixed name.
        toolAliases: Object.fromEntries(
          shape.tools.map((tool) => [tool.name, `${TOOL_PREFIX}${tool.name}`]),
        ),
        systemPrompt: shape.systemPrompt,
        tools: shape.builtInTools,
      },
      prompt: this.input,
    });
    const output = this.query[Symbol.asyncIterator]();
    this.messages = {
      next: async () => {
        const next = await output.next();
        if (
          !next.done &&
          (next.value.type === "assistant" ||
            next.value.type === "stream_event")
        ) {
          this.replied = true;
        }
        return next;
      },
    };
    this.touch();
  }

  get stderr() {
    return this.stderrTail.join("");
  }

  /**
   * Settles once the process has exited. Claude Code writes the last entries
   * of its transcript as it exits, a moment after `close`, so another process
   * on that transcript starts only after.
   */
  get exited() {
    return this.exit.promise;
  }

  close() {
    if (this.closed) {
      return;
    }
    this.closed = true;
    clearTimeout(this.idleTimer);
    if (this.busy || this.awaitingToolCallIds.length > 0) {
      // The SDK gives a process two seconds to end by itself once closed,
      // and Claude Code goes on with a turn until it is told to stop, to
      // answering the results below included.
      void this.query.interrupt().catch(() => undefined);
    }
    for (const deferred of this.results.values()) {
      deferred.resolve({
        content: [{ text: "The session ended.", type: "text" }],
        isError: true,
      });
    }
    this.results.clear();
    this.input.end();
    this.query.close();
    this.onClose();
  }

  /**
   * Starts a step on `seen`, our messages it answers. Until `endStep`, a
   * request for this session gets a process of its own instead.
   */
  beginStep(seen: string[]) {
    this.busy = true;
    this.awaitingToolCallIds = [];
    this.contextWindow = undefined;
    this.forkPoint = undefined;
    this.given = [];
    this.leaf = undefined;
    this.replied = false;
    this.seen = seen;
    this.seenAtForkPoint = undefined;
    this.besideTools = undefined;
    this.touch();
  }

  endStep() {
    this.busy = false;
    this.touch();
  }

  /** Switches the process to `modelId`, before a step that asks for it. */
  async useModel(modelId: string) {
    if (this.modelId !== modelId) {
      await this.query.setModel(modelId);
      this.modelId = modelId;
    }
  }

  /**
   * Switches the process to `effort`, before a step that asks for it: none
   * is the model's own default, as a process started without one runs at.
   */
  async useEffort(effort: EffortLevel | undefined) {
    if (this.effort !== effort) {
      await this.query.applyFlagSettings({ effortLevel: effort ?? null });
      this.effort = effort;
    }
  }

  /** Switches the process's fast mode, before a step that asks for it. */
  async useFast(fast: boolean) {
    if (this.fast !== fast) {
      await this.query.applyFlagSettings({ fastMode: fast });
      this.fast = fast;
    }
  }

  /** The level the process runs the model it is switched to at. */
  async runsAt() {
    // The SDK answers this and leaves it out of its types.
    const asked = this.query as Query & {
      getSettings?: () => Promise<{ applied?: { effort?: null | string } }>;
    };
    const settings = await asked.getSettings?.();
    return settings?.applied?.effort ?? undefined;
  }

  /** Carries this process on from what it saw, with what the request adds. */
  async continueWith(continuation: Continuation) {
    if (continuation.kind === "turn") {
      this.noteGiven(continuation.messages, { newTurn: true });
      this.send(turnContent(continuation.messages));
      return;
    }
    // Text that came in after the results (a note, or what the user typed
    // while the step ran or a card was up) goes beside them from the hook
    // that runs once they are all in, and the turn goes on: a turn that ends
    // on them reads to the model as told to stop. A hook's text can hold no
    // file, and Claude Code drops a document from a message it takes
    // mid-turn, so with a file, or notes too long for the hooks, the turn
    // ends on the results and what followed goes in after them as a turn of
    // its own.
    const { followedBy, results } = continuation;
    const notes = hookTexts(
      turnContent(
        followedBy.filter((message) => !isFromPerson(message)),
      ).flatMap((block) => (block.type === "text" ? [block.text] : [])),
    );
    if (isAllText(followedBy) && notes.length <= NOTE_HOOKS) {
      this.besideTools = {
        notes,
        said: followedBy
          .filter(isFromPerson)
          .map((message) => turnContent([message])),
      };
      this.noteTexts("note", notes);
      this.noteTexts("message", this.besideTools.said.flatMap(textsOf));
      this.seenAtForkPoint = this.seen.slice(
        0,
        this.seen.length -
          followedBy.filter((message) => !isTransient(message)).length,
      );
      for (const part of results) {
        this.resolveToolCall(part.toolCallId, toolResultToMCP(part.output));
      }
      this.noteGiven(followedBy, { newTurn: false });
      return;
    }
    this.endTurnAfterTools = followedBy.length > 0;
    try {
      for (const part of results) {
        this.resolveToolCall(part.toolCallId, toolResultToMCP(part.output));
      }
      if (followedBy.length > 0) {
        await endTurnOnResults(this);
        this.noteGiven(followedBy, { newTurn: false });
        this.send(turnContent(followedBy));
      }
    } finally {
      this.endTurnAfterTools = false;
    }
  }

  /**
   * Notes the transient messages among `messages` as given, as a new turn's
   * only notes when it starts one.
   */
  noteGiven(
    messages: LanguageModelV4Message[],
    { newTurn }: { newTurn: boolean },
  ) {
    if (newTurn) {
      this.notesGiven.clear();
    }
    for (const print of transientPrintsOf(messages)) {
      this.notesGiven.add(print);
    }
  }

  /** Answer a tool call the CLI made, whether or not its MCP call has arrived yet. */
  resolveToolCall(toolCallId: string, result: CallToolResult) {
    this.noteTexts("result", textsOf(result.content));
    this.deferred(toolCallId).resolve(result);
  }

  send(content: ContentBlockParam[]) {
    const uuid = randomUUID();
    void this.input.push(userMessage(content, uuid));
    this.forkPoint = uuid;
    this.noteTexts("message", textsOf(content));
  }

  private noteTexts(as: GivenText["as"], texts: string[]) {
    this.given.push(...texts.map((text) => ({ as, text })));
  }

  /**
   * One of the CLI's control requests the SDK carries without typing, reached
   * by name. Its answer is the caller's to check.
   */
  async control(name: string, ...args: unknown[]): Promise<unknown> {
    const target: object = this.query;
    const method: unknown =
      name in target ? Reflect.get(target, name) : undefined;
    if (typeof method !== "function") {
      throw new Error(`This Claude Agent SDK has no ${name}.`);
    }
    const result: unknown = await Reflect.apply(method, target, args);
    return result;
  }

  /**
   * The plan's usage windows alone: Claude Code otherwise also reads through
   * every chat in the account's folder, which takes seconds where there are many.
   */
  usage() {
    return this.query.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET(
      { skipBehaviors: true },
    );
  }

  supportedModels() {
    return this.query.supportedModels();
  }

  /** What the context holds on the current model, and how much it can. */
  contextUsage() {
    return this.query.getContextUsage({ detail: "summary" });
  }

  touch() {
    clearTimeout(this.idleTimer);
    const keptMs =
      this.awaitingToolCallIds.length > 0
        ? AWAITING_TOOLS_MS
        : this.isBranch && !this.busy
          ? BRANCH_IDLE_MS
          : IDLE_MS;
    this.idleTimer = setTimeout(() => this.close(), keptMs);
    this.idleTimer.unref();
  }

  /**
   * What one of the hooks that run once a step's tools are all answered
   * returns. The first to run also puts the person's words on the input, and
   * each takes the next piece of the notes.
   */
  private async afterTools(): Promise<SyncHookJSONOutput> {
    if (this.endTurnAfterTools) {
      return { continue: false, stopReason: END_TURN_REASON };
    }
    const note = this.besideTools?.notes.shift();
    // Claude Code tells the model of a hook's text as the hook's, and of a
    // message on its input as one "the user sent", which it reads in once
    // this hook is answered. Sent before the tools are answered instead, one
    // would have a search still running step aside for it.
    await Promise.all(
      (this.besideTools?.said.splice(0) ?? []).map((content) =>
        this.input.push(userMessage(content, randomUUID())),
      ),
    );
    return note === undefined
      ? {}
      : {
          hookSpecificOutput: {
            additionalContext: note,
            hookEventName: "PostToolBatch",
          },
        };
  }

  private deferred(toolCallId: string) {
    let deferred = this.results.get(toolCallId);
    if (!deferred) {
      deferred = new Deferred();
      this.results.set(toolCallId, deferred);
    }
    return deferred;
  }

  private mcpServer({ startsTogether, tools }: SessionShape) {
    const server = new McpServer(
      { name: SERVER_NAME, version: "1.0.0" },
      { capabilities: { tools: {} } },
    );
    // The low-level handlers, because our tools arrive as JSON Schema rather
    // than as the Zod shapes the high-level registration wants.
    server.server.setRequestHandler(ListToolsRequestSchema, () => ({
      tools: tools.map((tool) => ({
        // Always in the prompt, as with every other provider, rather than
        // deferred behind Claude Code's tool search, which we leave off.
        // Claude Code also swaps a result over 50,000 characters for a file
        // path and a short preview, and our tools cap their own output at
        // about that. 500,000 is the most it lets a tool raise the limit to.
        _meta: {
          "anthropic/alwaysLoad": true,
          "anthropic/maxResultSizeChars": 500_000,
        },
        // A scheduling hint for Claude Code and nothing else: it says nothing
        // of what the tool does, and `bash` carries it. Claude Code runs a
        // call on its own unless its tool has this, and a call of ours lasts
        // until our loop has run it, so a search beside it would wait that
        // long to start. The order our tools take effect in is our loop's,
        // which runs them; starting a call here only waits for its result.
        ...(startsTogether?.includes(tool.name) && {
          annotations: { readOnlyHint: true },
        }),
        description: tool.description,
        inputSchema: { ...tool.inputSchema, type: "object" as const },
        name: tool.name,
      })),
    }));
    server.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const toolUseId = request.params._meta?.[TOOL_USE_ID_META];
      if (typeof toolUseId !== "string") {
        return {
          content: [{ text: "The call carried no tool_use id.", type: "text" }],
          isError: true,
        };
      }
      const result = await this.deferred(toolUseId).promise;
      this.results.delete(toolUseId);
      return result;
    });
    return server;
  }
}

/** The text among a message's or a tool result's blocks. */
function textsOf(blocks: { text?: unknown; type: string }[]) {
  return blocks.flatMap((block) =>
    block.type === "text" && typeof block.text === "string" ? [block.text] : [],
  );
}

function userMessage(
  content: ContentBlockParam[],
  uuid: SDKUserMessage["uuid"],
): SDKUserMessage {
  return {
    // Our words go to the model as written: no `@path` reading a file
    // past our permissions, no `/name` running a command or skill of
    // Claude Code's own, and none of its turn-start attachments.
    client_composed: true,
    message: { content, role: "user" },
    parent_tool_use_id: null,
    type: "user",
    uuid,
  };
}

/**
 * The notes as texts a hook can each return, in order: as many whole notes as
 * fit in one, and a note too long for one cut at the end of a line.
 */
function hookTexts(notes: string[]) {
  const texts: string[] = [];
  for (const note of notes) {
    const joined = [...texts.slice(-1), note].join("\n\n");
    if (joined.length <= HOOK_TEXT_MAX) {
      texts.splice(-1, 1, joined);
      continue;
    }
    let rest = note;
    while (rest.length > HOOK_TEXT_MAX) {
      const lineEnd = rest.lastIndexOf("\n", HOOK_TEXT_MAX - 1) + 1;
      // With no line to end at, never between the halves of one character.
      const halves = /[\uD800-\uDBFF]/.test(rest.charAt(HOOK_TEXT_MAX - 1));
      const end = lineEnd || HOOK_TEXT_MAX - (halves ? 1 : 0);
      texts.push(rest.slice(0, end));
      rest = rest.slice(end);
    }
    texts.push(rest);
  }
  return texts;
}

/** Whether there are messages with something in them, and none has a file. */
function isAllText(messages: LanguageModelV4Message[]) {
  const blocks = turnContent(messages);
  return blocks.length > 0 && blocks.every((block) => block.type === "text");
}

export type TranscriptStart =
  | { kind: "fork"; at: string; from: string }
  | { kind: "new" }
  /** Reads a transcript up to one of its entries, and writes none. */
  | { kind: "read"; at: string; from: string };

function transcriptOptions(transcript: ClaudeCodeSession["transcript"]) {
  if (transcript === undefined) {
    return { persistSession: false };
  }
  const { claudeSessionId, start } = transcript;
  switch (start.kind) {
    case "new":
      return { sessionId: claudeSessionId };
    case "fork":
      return {
        forkSession: true,
        resume: start.from,
        resumeSessionAt: start.at,
        sessionId: claudeSessionId,
      };
    case "read":
      return {
        forkSession: true,
        persistSession: false,
        resume: start.from,
        resumeSessionAt: start.at,
      };
  }
}

/**
 * What has to match for a running process to answer a request. The model and
 * effort are left out: a process switches both in place. So is which tools
 * start together, which changes nothing the model is sent.
 */
export function sessionShapeKey(shape: SessionShape) {
  return JSON.stringify([
    shape.builtInTools,
    shape.configDir,
    shape.executablePath,
    shape.systemPrompt,
    shape.tools.map((tool) => [tool.name, tool.description, tool.inputSchema]),
  ]);
}

class Deferred<T> {
  readonly promise: Promise<T>;
  resolve!: (value: T) => void;
  constructor() {
    this.promise = new Promise((resolve) => {
      this.resolve = resolve;
    });
  }
}

/** An async iterable fed by `push`, which the CLI reads its turns from. */
class Pushable<T> implements AsyncIterable<T> {
  private done = false;
  private readonly queue: { taken: () => void; value: T }[] = [];
  private wake: (() => void) | undefined;

  end() {
    this.done = true;
    this.wake?.();
  }

  /** Settles once the reader has dealt with `value` and asks for the next. */
  push(value: T) {
    return new Promise<void>((taken) => {
      this.queue.push({ taken, value });
      this.wake?.();
    });
  }

  async *[Symbol.asyncIterator]() {
    while (true) {
      const next = this.queue.shift();
      if (next !== undefined) {
        yield next.value;
        next.taken();
        continue;
      }
      if (this.done) {
        return;
      }
      await new Promise<void>((resolve) => {
        this.wake = resolve;
      });
      this.wake = undefined;
    }
  }
}

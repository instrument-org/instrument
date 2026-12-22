// The same-behavior check's driver: it sends each scenario's prompt and acts
// around the turn through the workspace router's own procedures, the calls
// a window makes (`chats.ensure`, `message.create`, `session.stop`,
// `permissions.answer`), so every mode is reached the same way. Headless, a
// router client over the running actor answers them; in Studio, the
// renderer's oRPC client does, through `studio-drive run` with this file's
// default export.
//
// Loaded by plain node from studio-drive, so it imports nothing of the
// workspace's own and keeps to syntax type stripping can run.

import { execFileSync } from "node:child_process";
import { ulid } from "ulid";

import type { Scenario } from "./scenarios.ts";

/** The workspace router's procedures, by their dotted path. */
export interface CheckClient {
  call: (path: string, input: unknown) => Promise<unknown>;
  /**
   * Crashes the workspace's host (Studio's `debug.host.crash`), answering
   * whether it did; absent where there is no host to crash (headless).
   */
  crashHost?: () => Promise<{ crashed: boolean; why: string }>;
  /** The first answer of a live procedure, such as `chats.live.asks`. */
  first: (path: string, input: unknown) => Promise<unknown>;
}

/**
 * A client over a router client (`createRouterClient`), whose procedures are
 * functions at their path and whose live ones answer an async iterator.
 */
export function routerCheckClient(client: object): CheckClient {
  const procedureAt = (dotted: string) => {
    let at: unknown = client;
    for (const key of dotted.split(".")) {
      at =
        typeof at === "object" || typeof at === "function"
          ? Reflect.get(at as object, key)
          : undefined;
    }
    if (typeof at !== "function") {
      throw new Error(`The workspace router has no procedure ${dotted}.`);
    }
    return at as (input: unknown) => Promise<unknown>;
  };
  return {
    call: (dotted, input) => procedureAt(dotted)(input),
    first: async (dotted, input) => {
      const answer = await procedureAt(dotted)(input);
      if (
        answer === null ||
        typeof answer !== "object" ||
        !(Symbol.asyncIterator in answer)
      ) {
        return answer;
      }
      const iterator = (answer as AsyncIterable<unknown>)[
        Symbol.asyncIterator
      ]();
      const next: IteratorResult<unknown, unknown> = await iterator.next();
      await iterator.return?.();
      return next.value;
    },
  };
}

/** studio-drive's app, as `run` hands it to a script. */
interface StudioApp {
  rpc: (route: string, input: unknown) => Promise<unknown>;
  rpcFirst: (route: string, input: unknown) => Promise<unknown>;
}

/** A client over a Studio instance, whose workspace routes sit under `workspace.`. */
export function studioCheckClient(app: StudioApp): CheckClient {
  return {
    call: (dotted, input) => app.rpc(`workspace.${dotted}`, input),
    crashHost: async () => {
      try {
        await app.rpc("debug.host.crash", {});
        return { crashed: true, why: "answered" };
      } catch (error) {
        // The host ends before it answers, so the call in flight fails.
        const why = error instanceof Error ? error.message : String(error);
        return { crashed: true, why };
      }
    },
    first: (dotted, input) => app.rpcFirst(`workspace.${dotted}`, input),
  };
}

/**
 * A new session id, as a window makes one for a new chat: a ULID, so the
 * chat's session logs sort in the order they were made.
 */
export const newSessionId = () => `ses_${ulid()}`;

/** What a scenario that crashes the host found around the crash. */
export interface HostCrashFindings {
  /** Whether the host crashed; where there was no host to crash, the chat was stopped instead. */
  crashed: boolean;
  /**
   * How a call made right after the crash ended, and how long it took: it
   * should answer from the next run rather than fail.
   */
  callAfterCrash: { answered: boolean; ms: number; why?: string };
  /** Whether the open turn settled, no tool call left running and the chat idle. */
  interrupted: boolean;
  /** Whether a message sent after it got its reply. */
  nextMessage: boolean;
  /** Whether the background process the turn started was gone before the run ended it. */
  reaped: boolean;
  /** What the crash call answered. */
  why: string;
}

export interface ScenarioRun {
  /** The job a scenario that quits the app started in the background, by the pid it printed. */
  backgroundPid?: number;
  chatId: string;
  hostCrash?: HostCrashFindings;
  sessionId: string;
  timings: {
    /** From the prompt's send to the first part of the reply. */
    firstPartMs?: number;
    /** From the quit's signal mid-turn to every process of the app gone. */
    quitToExitMs?: number;
    /** From `session.stop` to the chat reading idle. */
    stopToIdleMs?: number;
    turnMs: number;
  };
  /** Whether the chat was still working when the wait gave up. */
  timedOut: boolean;
}

/** Field reads off answers that crossed as JSON or as plain objects. */
export const field = (value: unknown, key: string): unknown =>
  value !== null && typeof value === "object"
    ? Reflect.get(value, key)
    : undefined;

/** The value as a list, or an empty one when it is none. */
export const listOf = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : [];

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The chat's messages as `message.list` answers them, a plain array either way. */
export async function listMessages(
  client: CheckClient,
  chatId: string,
  sessionId: string,
): Promise<unknown[]> {
  const listed = await client.call("message.list", { id: chatId, sessionId });
  const messages = Array.isArray(listed) ? listed : field(listed, "messages");
  return listOf(messages);
}

/**
 * Sends the scenario's prompt in a new chat and waits for the chat to settle,
 * doing what the scenario asks around the turn.
 */
export async function runScenario(
  client: CheckClient,
  scenario: Scenario,
  { modelURI, timeoutMs = 120_000 }: { modelURI: string; timeoutMs?: number },
): Promise<ScenarioRun> {
  if (scenario.before === "createProject") {
    await client.call("projects.create", { name: "Same behavior" });
  }
  const sessionId = newSessionId();
  const ensured = await client.call("chats.ensure", {
    firstWords: scenario.prompt.slice(0, 40),
    sessionId,
  });
  const chatId = String(field(ensured, "id"));
  const sentAt = Date.now();
  await client.call("message.create", {
    id: chatId,
    modelURI,
    newSessionId: sessionId,
    prompt: scenario.prompt,
  });
  const timings: ScenarioRun["timings"] = { turnMs: 0 };
  const deadline = sentAt + timeoutMs;

  if (scenario.crashHostOnceRunning) {
    const hostCrash = await crashOnceRunning(client, scenario, {
      chatId,
      deadline,
      modelURI,
      sentAt,
      sessionId,
      timings,
    });
    timings.turnMs = Date.now() - sentAt;
    return {
      chatId,
      hostCrash,
      sessionId,
      timedOut: Date.now() >= deadline,
      timings,
    };
  }

  if (scenario.quitOnceRunning) {
    // The quit is the runner's: the driver runs inside the app it ends.
    let backgroundPid: number | undefined;
    while (Date.now() < deadline) {
      const messages = await listMessages(client, chatId, sessionId);
      timings.firstPartMs ??= hasReplyPart(messages)
        ? Date.now() - sentAt
        : undefined;
      backgroundPid = backgroundPidOf(messages);
      if (backgroundPid !== undefined && bashRunning(messages)) break;
      await sleep(50);
    }
    timings.turnMs = Date.now() - sentAt;
    return {
      backgroundPid,
      chatId,
      sessionId,
      timedOut: Date.now() >= deadline,
      timings,
    };
  }

  if (scenario.stopOnceRunning) {
    while (Date.now() < deadline) {
      const messages = await listMessages(client, chatId, sessionId);
      timings.firstPartMs ??= hasReplyPart(messages)
        ? Date.now() - sentAt
        : undefined;
      if (bashRunning(messages)) break;
      await sleep(50);
    }
    const stoppedAt = Date.now();
    await client.call("session.stop", { id: chatId, sessionId });
    const waited = await waitForIdle(client, chatId, {
      deadline,
      sessionId,
      timings,
    });
    timings.stopToIdleMs = waited.settledAt - stoppedAt;
    timings.turnMs = waited.settledAt - sentAt;
    return { chatId, sessionId, timedOut: waited.timedOut, timings };
  }

  for (;;) {
    const waited = await waitForIdle(client, chatId, {
      deadline,
      sessionId,
      timings,
      sentAt,
    });
    if (waited.asks.length === 0 || scenario.answerAsks === undefined) {
      timings.turnMs = waited.settledAt - sentAt;
      return { chatId, sessionId, timedOut: waited.timedOut, timings };
    }
    for (const askId of waited.asks) {
      await client.call("permissions.answer", {
        askId,
        decision: scenario.answerAsks,
        id: chatId,
      });
    }
  }
}

/** Whether the process is still running, as `kill -0` answers. */
export function isRunning(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** The pid a `bash` call printed as `background pid <n>`. */
function backgroundPidOf(messages: unknown[]): number | undefined {
  for (const message of messages) {
    for (const part of partsOf(message)) {
      if (field(part, "type") !== "tool-bash") continue;
      const found = /background pid (\d+)/.exec(
        JSON.stringify(field(part, "output") ?? ""),
      );
      if (found) return Number(found[1]);
    }
  }
  return undefined;
}

/**
 * Crashes the host once the turn's background job has printed its pid and a
 * `bash` call of the turn is running, or stops the chat where there is no
 * host to crash, then checks what the scenario's checks ask: a call made in the
 * gap answers, the open turn settles, the background process the turn
 * started is gone, and a next message gets its reply. A background process
 * still running at the end is ended by its pid, since this run's turn
 * started it.
 */
async function crashOnceRunning(
  client: CheckClient,
  scenario: Scenario,
  {
    chatId,
    deadline,
    modelURI,
    sentAt,
    sessionId,
    timings,
  }: {
    chatId: string;
    deadline: number;
    modelURI: string;
    sentAt: number;
    sessionId: string;
    timings: ScenarioRun["timings"];
  },
): Promise<HostCrashFindings> {
  let backgroundPid: number | undefined;
  while (Date.now() < deadline) {
    const messages = await listMessages(client, chatId, sessionId);
    timings.firstPartMs ??= hasReplyPart(messages)
      ? Date.now() - sentAt
      : undefined;
    backgroundPid = backgroundPidOf(messages);
    if (backgroundPid !== undefined && bashRunning(messages)) break;
    await sleep(50);
  }
  const crash = client.crashHost
    ? await client.crashHost()
    : { crashed: false, why: "no host to crash" };
  const callFrom = Date.now();
  const callAfterCrash = await client
    .call("chats.byId", { id: chatId })
    .then(() => ({ answered: true, ms: Date.now() - callFrom }))
    .catch((error: unknown) => ({
      answered: false,
      ms: Date.now() - callFrom,
      why: error instanceof Error ? error.message : String(error),
    }));
  if (!crash.crashed) {
    await client.call("session.stop", { id: chatId, sessionId });
  }
  await waitForIdle(client, chatId, { deadline, sessionId, timings });
  const settled = await listMessages(client, chatId, sessionId);
  const row = await client.call("chats.byId", { id: chatId });
  const interrupted = turnSettled(row, settled);
  const reaped = backgroundPid !== undefined && !isRunning(backgroundPid);
  if (backgroundPid !== undefined && isRunning(backgroundPid)) {
    process.kill(backgroundPid, "SIGTERM");
  }
  const { nextPrompt } = scenario.crashHostOnceRunning ?? { nextPrompt: "" };
  await client.call("message.create", {
    id: chatId,
    modelURI,
    prompt: nextPrompt,
    sessionId,
  });
  await waitForIdle(client, chatId, {
    deadline,
    sentAt: Date.now(),
    sessionId,
    timings: { turnMs: 0 },
  });
  const after = await listMessages(client, chatId, sessionId);
  const replied = after
    .slice(settled.length)
    .some(
      (message) =>
        field(message, "role") === "assistant" &&
        partsOf(message).some(
          (part) =>
            field(part, "type") === "text" &&
            String(field(part, "text")).trim() !== "",
        ),
    );
  return {
    callAfterCrash,
    crashed: crash.crashed,
    interrupted,
    nextMessage: replied,
    reaped,
    why: crash.why,
  };
}

/** Idle has to hold this long once the chat was seen working, and longer when it never was. */
const IDLE_AFTER_WORK_MS = 1500;
const IDLE_NEVER_WORKED_MS = 5000;

/**
 * Waits until the chat has stopped working, or one of its permission cards
 * is open, which it stands on until someone answers. Answers the open
 * cards' ask ids, and when the chat was first seen settled.
 */
async function waitForIdle(
  client: CheckClient,
  chatId: string,
  {
    deadline,
    sentAt,
    sessionId,
    timings,
  }: {
    deadline: number;
    sentAt?: number;
    sessionId: string;
    timings: ScenarioRun["timings"];
  },
): Promise<{ asks: string[]; settledAt: number; timedOut: boolean }> {
  let sawWork = false;
  let idleSince = 0;
  while (Date.now() < deadline) {
    if (sentAt !== undefined && timings.firstPartMs === undefined) {
      const messages = await listMessages(client, chatId, sessionId);
      if (hasReplyPart(messages)) timings.firstPartMs = Date.now() - sentAt;
    }
    const asks = await client.first("chats.live.asks", { id: chatId });
    const permissionAsks = (Array.isArray(asks) ? asks : [])
      .filter((ask) => field(ask, "kind") !== "question")
      .map((ask) => String(field(ask, "id")));
    if (permissionAsks.length > 0)
      return { asks: permissionAsks, settledAt: Date.now(), timedOut: false };
    const row = await client.call("chats.byId", { id: chatId });
    if (field(row, "working") === true) {
      sawWork = true;
      idleSince = 0;
    } else {
      idleSince ||= Date.now();
      if (
        Date.now() - idleSince >
        (sawWork ? IDLE_AFTER_WORK_MS : IDLE_NEVER_WORKED_MS)
      ) {
        return { asks: [], settledAt: idleSince, timedOut: false };
      }
    }
    await sleep(100);
  }
  return { asks: [], settledAt: Date.now(), timedOut: true };
}

const partsOf = (message: unknown): unknown[] => {
  const parts = field(message, "parts");
  return Array.isArray(parts) ? parts : [];
};

function hasReplyPart(messages: unknown[]) {
  return messages.some(
    (message) =>
      field(message, "role") === "assistant" && partsOf(message).length > 0,
  );
}

/**
 * Whether the chat's turn settled: the chat no longer working, and no tool
 * call of it left running.
 */
export function turnSettled(row: unknown, messages: unknown[]) {
  return (
    field(row, "working") !== true &&
    !messages.some((message) =>
      partsOf(message).some(
        (part) =>
          String(field(part, "type")).startsWith("tool-") &&
          field(part, "state") === "input-available",
      ),
    )
  );
}

/**
 * Whether a `bash` call of the turn has started its command: in flight
 * (`input-available`, which it also is once its input is read and before it
 * starts) and stamped `startedAt`.
 */
function bashRunning(messages: unknown[]) {
  return messages.some((message) =>
    partsOf(message).some(
      (part) =>
        field(part, "type") === "tool-bash" &&
        field(part, "state") === "input-available" &&
        field(field(part, "metadata"), "startedAt") !== undefined,
    ),
  );
}

/** A process the probe found: its id and its command line. */
export interface ProbedProcess {
  command: string;
  pid: number;
}

/**
 * Every process under `rootPid`, and every other one whose command line
 * names one of `places`, since a process the agent started may have been
 * moved out from under the process that started it.
 */
export function processesOf(
  rootPid: number | undefined,
  places: readonly string[],
): ProbedProcess[] {
  const rows = processRows();
  const under = new Set(rootPid === undefined ? [] : [rootPid]);
  for (let grew = true; grew;) {
    grew = false;
    for (const row of rows) {
      if (!under.has(row.pid) && under.has(row.ppid)) {
        under.add(row.pid);
        grew = true;
      }
    }
  }
  return rows
    .filter(
      (row) =>
        row.pid !== rootPid &&
        row.pid !== process.pid &&
        (under.has(row.pid) ||
          places.some((place) => row.command.includes(place))) &&
        !row.command.startsWith("ps ") &&
        !row.command.includes(WINDOWS_LISTING),
    )
    .map(({ command, pid }) => ({ command, pid }));
}

/** What lists every process on Windows, which has no `ps`. */
const WINDOWS_LISTING =
  "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,CommandLine | ConvertTo-Json -Compress";

/** Every process on this computer, with its parent and its command line. */
function processRows(): (ProbedProcess & { ppid: number })[] {
  if (process.platform === "win32") {
    const listed = execFileSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_LISTING],
      { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
    );
    // One process comes as an object rather than a list of one.
    const parsed: unknown = JSON.parse(listed);
    return (Array.isArray(parsed) ? parsed : [parsed]).flatMap((row) => {
      const pid = field(row, "ProcessId");
      const ppid = field(row, "ParentProcessId");
      const command = field(row, "CommandLine");
      return typeof pid === "number" && typeof ppid === "number"
        ? [{ command: typeof command === "string" ? command : "", pid, ppid }]
        : [];
    });
  }
  const listed = execFileSync("ps", ["-A", "-o", "pid=,ppid=,command="], {
    encoding: "utf8",
  });
  return listed.split("\n").flatMap((line) => {
    const match = line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/);
    return match
      ? [
          {
            command: match[3] ?? "",
            pid: Number(match[1]),
            ppid: Number(match[2]),
          },
        ]
      : [];
  });
}

/**
 * Processes the workspace starts once and keeps for its life, which a
 * scenario may be the first to start: tsx's esbuild service, and the
 * sandbox's watch of the system log.
 */
const LONG_LIVED = [/esbuild --service/, /\/usr\/bin\/log stream /];

/**
 * The command lines of the processes `processesOf` finds that were not
 * running before (`before`, their ids) and still are a few seconds on.
 */
export async function settledProcesses(
  before: ReadonlySet<number>,
  rootPid: number | undefined,
  places: readonly string[],
): Promise<string[]> {
  let started: string[] = [];
  for (const deadline = Date.now() + 5000; Date.now() < deadline;) {
    started = processesOf(rootPid, places)
      .filter(
        (each) =>
          !before.has(each.pid) &&
          !LONG_LIVED.some((pattern) => pattern.test(each.command)),
      )
      .map((each) => each.command);
    if (started.length === 0) break;
    await sleep(250);
  }
  return started;
}

/**
 * studio-drive's entry: runs one scenario against the instance and answers
 * what the headless driver answers, or adds the scripted model as a provider
 * and makes it the default, answering its model URI.
 *
 *   node studio-drive.mjs run packages/workspace/evals/same-behavior/driver.ts --args '{"scenario":{…},"modelURI":"…"}'
 *   node studio-drive.mjs run packages/workspace/evals/same-behavior/driver.ts --args '{"register":{"baseURL":"…","modelId":"…"}}'
 */
export default async (
  app: StudioApp,
  args:
    | { modelURI: string; scenario: Scenario }
    | { register: { baseURL: string; modelId: string } },
) => {
  if ("register" in args) {
    const { registerStub } =
      await import("../../../../.agents/skills/studio-chrome-devtools/scripts/drive/model-stub.mjs");
    return (await registerStub(app.rpc, args.register, "Scripted")).uri;
  }
  return await runScenario(studioCheckClient(app), args.scenario, {
    modelURI: args.modelURI,
  });
};

import { type HostClient } from "@instrument-org/workspace/workspace-host-protocol";
import { ChatIdSchema } from "@instrument-org/workspace/schemas";
import type { MessageBoxOptions } from "electron";
import {
  overPort,
  serveOnPort,
} from "@instrument-org/workspace/workspace-host-link";
import { os } from "@orpc/server";
import { MessageChannel } from "node:worker_threads";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { createActor, fromPromise } from "xstate";

import { quitMachine } from "./quit-machine";

const channels: MessageChannel[] = [];

// Each test imports the quit afresh (`freshQuit`); the first transform of
// its modules is done here, so a loaded machine's slow first import counts
// against no test's own time.
beforeAll(async () => {
  await import("./quit-workspace");
}, 60_000);

beforeEach(() => {
  // Only the timers: the ports' messages cross on the real event loop.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  // AbortSignal.timeout runs on a timer of Node's own, which fake timers
  // do not reach.
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    const controller = new AbortController();
    setTimeout(() => {
      controller.abort(new DOMException("The call timed out", "TimeoutError"));
    }, ms);
    return controller.signal;
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const channel of channels.splice(0)) {
    channel.port1.close();
  }
});

/** Main's side of the quit afresh, reaching the workspace in its host process. */
async function freshQuit() {
  vi.resetModules();
  const client = await import("./workspace-host-client");
  const quit = await import("./quit");
  const stages = await import("./quit-workspace");
  const reasons = await import("./quit-reasons");
  const facts = await import("./agent-facts");
  return { ...client, ...quit, ...stages, ...reasons, ...facts };
}

const held = os.handler(() => new Promise<never>(() => undefined));

/**
 * Run `run` of the host process over a node port, its thread held: it
 * answers nothing, but for the quit's questions given an answer (`answers`).
 */
function heldRun(
  run: number,
  answers: {
    aliveAgentCount?: { count: number };
    aliveChatCount?: { count: number };
    hasRunOwed?: boolean;
    runningJobs?: { command: string }[];
  } = {},
) {
  const channel = new MessageChannel();
  channels.push(channel);
  const answer = (value: unknown) =>
    value === undefined ? held : os.handler(() => value);
  serveOnPort(
    {
      internal: {
        control: {
          quit: {
            closeBrowserSessions: held,
            disposeRecords: held,
            runningJobs: answer(answers.runningJobs),
            stopAgents: held,
            stopServices: held,
          },
        },
        inbox: { post: held },
        schedules: { hasRunOwed: answer(answers.hasRunOwed) },
      },
      workspace: {
        chats: {
          agentStatus: {
            aliveAgentCount: answer(answers.aliveAgentCount),
            aliveChatCount: answer(answers.aliveChatCount),
          },
        },
      },
    },
    channel.port1,
    {},
  );
  const { client, closed } = overPort<HostClient>(channel.port2);
  return {
    bind: { client, closed, run, state: {} as never },
    end: () => {
      channel.port1.close();
    },
  };
}

/** Lets messages cross the node ports, and their answers come back. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 10; turn++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/** What quitting now would stop, read as the idle restart reads it. */
function readWork(host: Awaited<ReturnType<typeof freshQuit>>) {
  host.startQuit(quitMachine, {
    runningWork: async () => ({
      ...(await host.readWorkspaceWork(host.hostClientNow)),
      dictating: false,
      unsavedDrafts: false,
      unsavedFiles: false,
    }),
  });
  let read: string | undefined;
  void host.readRunningWork().then((work) => {
    read = work;
  });
  return () => read;
}

describe("what quitting would stop, with the workspace in its host process", () => {
  it("is unknown while the host does not answer", async () => {
    const host = await freshQuit();
    const run = heldRun(1);
    void host.bindHostRun(run.bind);
    host.noteHostStarted(1);

    const read = readWork(host);
    await settle();
    expect(read()).toBe(undefined);
    await vi.advanceTimersByTimeAsync(host.QUIT_QUESTION_MS);
    await settle();
    expect(read()).toBe("unknown");
  });

  it.each([
    [true, "busy"],
    [false, "idle"],
  ])(
    "with nothing at work and a scheduled run owed (%s) is %s",
    async (hasRunOwed, expected) => {
      const host = await freshQuit();
      const run = heldRun(1, {
        aliveAgentCount: { count: 0 },
        hasRunOwed,
        runningJobs: [],
      });
      void host.bindHostRun(run.bind);
      host.noteHostStarted(1);

      const read = readWork(host);
      await settle();
      expect(read()).toBe(expected);
    },
  );

  it("is nothing once the host has ended, and nothing runs to stop", async () => {
    const host = await freshQuit();
    const run = heldRun(1);
    void host.bindHostRun(run.bind);
    host.noteHostStarted(1);
    run.end();
    await settle();

    const read = readWork(host);
    await settle();
    expect(read()).toBe("idle");
  });
});

describe("the quit question, with the workspace in its host process", () => {
  /** The quit question over the workspace's reasons alone, with what it asked, the chats named `atWork` at work as the host last said. */
  async function askQuit(
    answers: Parameters<typeof heldRun>[1],
    atWork: string[] = [],
  ) {
    const host = await freshQuit();
    host.takeAgentFacts({
      atWork: {
        chats: atWork.map((title) => ({
          id: ChatIdSchema.parse(`2026-12-23-${title.toLowerCase()}`),
          title,
        })),
        pages: [],
      },
      connections: {} as never,
      schedules: { any: false, here: false, underWay: [], waiting: [] },
    });
    const run = heldRun(1, answers);
    void host.bindHostRun(run.bind);
    host.noteHostStarted(1);
    host.addWorkspaceQuitReasons(host.hostClientNow);
    const capture = vi.fn();
    const showQuestion = vi.fn((_: MessageBoxOptions) => Promise.resolve(0));
    const confirmed = host.confirmQuit({
      ask: { byPerson: true },
      capture,
      showQuestion,
    });
    await settle();
    await vi.advanceTimersByTimeAsync(host.QUIT_QUESTION_MS);
    await settle();
    return {
      asked: showQuestion.mock.calls.map(
        ([{ detail, message }]: [MessageBoxOptions]) => `${message}\n${detail}`,
      ),
      capture,
      confirmed: await confirmed,
    };
  }

  it.each([
    {
      answered: "chats",
      answers: { aliveChatCount: { count: 2 } },
      reports: 1,
    },
    {
      answered: "jobs",
      answers: { runningJobs: [{ command: "npm run dev" }] },
      reports: 0,
    },
  ])(
    "asks over the $answered where the other question does not answer in time",
    async ({ answered, answers, reports }) => {
      const { asked, capture, confirmed } = await askQuit(answers);
      expect(asked).toHaveLength(1);
      expect(asked[0]).toMatch(
        answered === "chats" ? "Stop 2 chats and quit?" : "npm run dev",
      );
      expect(confirmed).toBe(false);
      expect(capture).toHaveBeenCalledTimes(reports);
    },
  );

  it("asks over the chats the host last said were at work where it does not answer in time", async () => {
    const { asked, confirmed } = await askQuit({}, ["Flights", "Recipes"]);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatch("Stop 2 chats and quit?");
    expect(confirmed).toBe(false);
  });

  it("quits without asking where neither question answers in time and no chat was at work", async () => {
    const { asked, capture, confirmed } = await askQuit({});
    expect(asked).toEqual([]);
    expect(confirmed).toBe(true);
    expect(capture).toHaveBeenCalledOnce();
  });
});

describe("the quit, with the workspace in its host process", () => {
  it("sends the records and stops the host before its deadline while the host does not answer", async () => {
    const host = await freshQuit();
    const run = heldRun(1);
    void host.bindHostRun(run.bind);
    host.noteHostStarted(1);
    const done: string[] = [];
    const capture = vi.fn();
    const stages = host.workspaceQuitStages({
      capture,
      host: host.hostClientNow,
      sendRecords: () => {
        done.push("records sent");
        return Promise.resolve();
      },
      stopHostProcess: () => {
        done.push("host stopped");
        return Promise.resolve();
      },
      warn: () => undefined,
    });
    const quit = createActor(
      quitMachine.provide({
        actions: {
          announce: (_, { stage }) => {
            done.push(stage);
          },
          exit: () => {
            done.push("exit");
          },
        },
        actors: {
          closeBrowserSessions: fromPromise(stages.closeBrowserSessions),
          stopAgents: fromPromise(stages.stopAgents),
          stopServices: fromPromise(stages.stopServices),
        },
        delays: { teardown: host.QUIT_TEARDOWN_MS },
      }),
    ).start();

    quit.send({ type: "unattendedQuitRequested" });
    await vi.advanceTimersByTimeAsync(host.QUIT_TEARDOWN_MS - 1);

    expect(done).toEqual([
      "started",
      "stopping agents",
      "tearing down browser views",
      "records sent",
      "host stopped",
      "services settled",
      "exiting",
      "exit",
    ]);
    expect(capture).not.toHaveBeenCalled();
  });

  it("stops the host while the copier makes its last send, once the records are disposed", async () => {
    const host = await freshQuit();
    const done: string[] = [];
    let finishSend = () => {};
    const recordsSent = new Promise<void>((resolve) => {
      finishSend = resolve;
    });
    let finishStop = () => {};
    const hostStopped = new Promise<void>((resolve) => {
      finishStop = resolve;
    });
    const stages = host.workspaceQuitStages({
      capture: vi.fn(),
      host: host.hostClientNow,
      sendRecords: async () => {
        done.push("sending records");
        await recordsSent;
        done.push("records sent");
      },
      stopHostProcess: async () => {
        done.push("stopping host");
        await hostStopped;
        done.push("host stopped");
      },
      warn: () => undefined,
    });

    const stopped = stages.stopServices();
    // The send is still under way when the host is asked to stop.
    await vi.waitFor(() => {
      expect(done).toEqual(["sending records", "stopping host"]);
    });
    finishStop();
    finishSend();
    await stopped;

    expect(done).toEqual([
      "sending records",
      "stopping host",
      "host stopped",
      "records sent",
    ]);
  });
});

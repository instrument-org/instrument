import { type DraftOp } from "@/shared/drafts";
import {
  browserTargetOf,
  ChatIdSchema,
  StoreId,
} from "@instrument-org/workspace/schemas";
import {
  type AgentFacts,
  type AgentNews,
  type AgentWord,
} from "@instrument-org/workspace/workspace-host-protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { captured, host } = vi.hoisted(() => ({
  captured: [] as unknown[],
  host: {
    waiting: [] as (() => void)[],
    run: undefined as { run: number } | undefined,
  },
}));
vi.mock("./electron-logger", () => ({
  createScopedLogger: () => ({ error: vi.fn(), warn: vi.fn() }),
}));
vi.mock("./capture-server-exception", () => ({
  captureServerException: (error: unknown) => captured.push(error),
}));
vi.mock("./workspace-host-client", () => ({
  isWorkspaceNotStarted: () => false,
  whenHostReady: async () => {
    while (host.run === undefined) {
      await new Promise<void>((resolve) => {
        host.waiting.push(resolve);
      });
    }
    return { client: host.run, run: host.run.run };
  },
}));

/** One run of the host process, whose word to the app a test says; each opening starts with what it says next. */
class Run {
  static count = 0;
  readonly run = (Run.count += 1);
  opened = 0;
  private readonly said: (AgentWord | "end")[] = [];
  private wake: (() => void) | undefined;
  readonly internal = {
    events: {
      agent: () => {
        this.opened += 1;
        return Promise.resolve(this.words());
      },
    },
  };

  say(...words: (AgentWord | "end")[]): void {
    this.said.push(...words);
    this.wake?.();
  }

  private async *words(): AsyncGenerator<AgentWord> {
    for (;;) {
      const next = this.said.shift();
      if (next === "end") {
        return;
      }
      if (next !== undefined) {
        yield next;
        continue;
      }
      await new Promise<void>((resolve) => {
        this.wake = resolve;
      });
    }
  }
}

function start(run: Run): void {
  host.run = run;
  for (const wake of host.waiting.splice(0)) {
    wake();
  }
}

/** Ends the run as a crash does: its ports close, and so its stream, before its end is told. */
async function crash(run: Run): Promise<void> {
  host.run = undefined;
  run.say("end");
  await settled();
  const { emitHostEnd } = await import("./workspace-host-runs");
  emitHostEnd({ cutOff: true, pid: 4242, reason: "crashed", run: run.run });
}

const CHAT = ChatIdSchema.parse("2026-12-23-flights");
const PAGE = browserTargetOf(StoreId.newTabId());

const CONNECTIONS: AgentFacts["connections"] = {
  accounts: [],
  disabled: ["key-1"],
  keys: [],
  people: [],
  signedOut: [],
};

const facts = (
  atWork: Partial<AgentFacts["atWork"]> = {},
  schedules: Partial<AgentFacts["schedules"]> = {},
): AgentWord => ({
  facts: {
    atWork: { chats: [], pages: [], ...atWork },
    connections: CONNECTIONS,
    schedules: {
      any: false,
      here: false,
      underWay: [],
      waiting: [],
      ...schedules,
    },
  },
  type: "facts",
});
const AT_WORK = facts(
  { chats: [{ id: CHAT, title: "Flights" }], pages: [PAGE] },
  { any: true, here: true, underWay: [{ chatId: CHAT }] },
);
const answered = (id: string): AgentWord => ({
  news: {
    chatId: CHAT,
    draftsAnswered: [id],
    links: [],
    type: "turnEnded",
  },
  type: "news",
});

const settled = () => vi.advanceTimersByTimeAsync(0);

/** The modules afresh, each knowing nothing yet. */
async function load() {
  vi.resetModules();
  const modules = await Promise.all([
    import("./agent-facts"),
    import("./follow-agent"),
    import("../drafts/follow-sent-drafts"),
    import("../browser-view/agent-work"),
  ]);
  const [known, follow, drafts, work] = modules;
  return { ...known, ...follow, ...drafts, ...work };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse("2026-12-23T10:00:00.000Z"));
  captured.length = 0;
  host.run = undefined;
  host.waiting.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
});

describe("following what the workspace tells main", () => {
  it("finishes the next draft past a reader that throws, reporting each throw", async () => {
    const { draftsReader, followAgent } = await load();
    const applied: DraftOp[] = [];
    const thrower = {
      facts: () => {
        throw new Error("on the facts");
      },
      news: () => {
        throw new Error("on the news");
      },
      what: "a reader that throws",
    };
    let isFirst = true;
    followAgent([
      thrower,
      draftsReader({
        apply: (ops) => {
          if (isFirst) {
            isFirst = false;
            throw new Error("on the first draft");
          }
          applied.push(...ops);
        },
        settle: () => Promise.resolve(),
      }),
    ]);
    const run = new Run();
    start(run);
    run.say(AT_WORK, answered("d1"), answered("d2"));
    await settled();

    expect(applied).toEqual([{ id: "d2", type: "finish" }]);
    expect(captured.map(String).toSorted()).toEqual([
      "Error: on the facts",
      "Error: on the first draft",
      "Error: on the news",
      "Error: on the news",
    ]);
  });

  it("holds up no reader for one that never settles, which takes its own news one at a time", async () => {
    const { followAgent } = await load();
    const slow = vi.fn(
      (_news: AgentNews) => new Promise<void>(() => undefined),
    );
    const other = vi.fn();
    followAgent([
      { news: slow, what: "a reader that never settles" },
      { facts: other, news: other, what: "another" },
    ]);
    const run = new Run();
    start(run);
    run.say(answered("d1"), answered("d2"), AT_WORK);
    await settled();

    expect(other).toHaveBeenCalledTimes(3);
    expect(slow).toHaveBeenCalledOnce();
  });

  it("hands each reader what was at work as a run dies, then counts none, a page's last work standing", async () => {
    const {
      followAgent,
      hostConnections,
      isAgentAtWorkIn,
      isScheduledRunUnderWay,
      lastAgentWork,
      noteAgentWork,
    } = await load();
    const ended = vi.fn();
    followAgent([{ ended, what: "a reader" }]);
    const run = new Run();
    start(run);
    noteAgentWork(PAGE);
    const workedAt = Date.now();
    run.say(AT_WORK);
    await vi.advanceTimersByTimeAsync(5000);
    expect([isAgentAtWorkIn(PAGE), isScheduledRunUnderWay(CHAT)]).toEqual([
      true,
      true,
    ]);

    await crash(run);

    expect(ended).toHaveBeenCalledExactlyOnceWith(
      {
        atWork: { chats: [{ id: CHAT, title: "Flights" }], pages: [PAGE] },
        connections: CONNECTIONS,
        schedules: {
          any: true,
          here: true,
          underWay: [{ chatId: CHAT }],
          waiting: [],
        },
      },
      expect.objectContaining({ cutOff: true }),
    );
    expect([isAgentAtWorkIn(PAGE), isScheduledRunUnderWay(CHAT)]).toEqual([
      false,
      false,
    ]);
    expect(lastAgentWork(PAGE)).toBe(workedAt);
    // What was connected is still what is shown while the next run starts.
    expect(hostConnections()).toEqual(CONNECTIONS);
  });

  it("counts nothing as at work by facts that come once their run has ended", async () => {
    const { followAgent, isAgentAtWorkIn } = await load();
    followAgent([]);
    const run = new Run();
    start(run);
    await settled();
    const { emitHostEnd } = await import("./workspace-host-runs");
    emitHostEnd({ cutOff: true, pid: 4242, reason: "crashed", run: run.run });
    run.say(AT_WORK);
    await settled();

    expect(isAgentAtWorkIn(PAGE)).toBe(false);
  });

  it("keeps what is at work through a stream that ends with its run up, and has the drafts settled as it opens again", async () => {
    const { draftsReader, followAgent, isAgentAtWorkIn } = await load();
    const settle = vi.fn((_claimedBefore: number) => Promise.resolve());
    followAgent([draftsReader({ apply: vi.fn(), settle })]);
    const run = new Run();
    start(run);
    run.say(AT_WORK);
    await settled();
    // The launch settles what it found itself, so the first gives none back.
    expect(settle.mock.calls).toEqual([[Number.NEGATIVE_INFINITY]]);

    run.say("end");
    await settled();
    expect(isAgentAtWorkIn(PAGE)).toBe(true);
    run.say(facts());
    await vi.advanceTimersByTimeAsync(1000);

    expect(run.opened).toBe(2);
    expect(isAgentAtWorkIn(PAGE)).toBe(false);
    // A draft claimed in the minute before may still be on its way.
    expect(settle.mock.calls.slice(1)).toEqual([[Date.now() - 60_000]]);
  });

  it("has the next run's opening give back the drafts claimed before the run ended, and none since", async () => {
    const { draftsReader, followAgent } = await load();
    const settle = vi.fn((_claimedBefore: number) => Promise.resolve());
    followAgent([draftsReader({ apply: vi.fn(), settle })]);
    const run = new Run();
    start(run);
    await settled();
    await crash(run);
    const endedAt = Date.now();
    await vi.advanceTimersByTimeAsync(5000);
    start(new Run());
    await settled();

    expect(settle.mock.calls.slice(1)).toEqual([[endedAt]]);
  });
});

describe("whether an agent is at work in a page", () => {
  it("counts a page an agent just sent a command, whose facts are on their way", async () => {
    const { isAgentAtWorkIn, noteAgentWork } = await load();
    expect(isAgentAtWorkIn(PAGE)).toBe(false);
    noteAgentWork(PAGE);
    expect(isAgentAtWorkIn(PAGE)).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(isAgentAtWorkIn(PAGE)).toBe(false);
  });

  it("keeps what was known where the workspace has not read its chats yet", async () => {
    const { takeAgentFacts } = await load();
    const known = { chats: [{ id: CHAT, title: "Flights" }] };
    const take = (word: AgentWord) =>
      word.type === "facts" ? takeAgentFacts(word.facts) : undefined;
    take(facts(known, { any: true }));
    expect(
      take(facts({ chats: "not read" }, { any: "not read" })),
    ).toMatchObject({ atWork: known, schedules: { any: true } });
  });
});

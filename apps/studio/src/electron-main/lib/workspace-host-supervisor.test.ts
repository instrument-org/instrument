import {
  HOST_BAD_START_EXIT_CODE,
  HOST_ERROR,
  HOST_PROTOCOL_VERSION,
  type HostRequest,
  type HostResponse,
  type HostWatchdogNote,
} from "@instrument-org/workspace/workspace-host-protocol";
import ms from "ms";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  HOST_HELLO_WAIT_MS,
  HOST_RESTART_LIMIT,
  HOST_START_WAIT_MS,
  type HostEnd,
  HostSupervisor,
  type SupervisedEnd,
  type SupervisedRun,
} from "./workspace-host-supervisor";

/** Longer than any delay before a restart. */
const PAST_EVERY_DELAY = ms("1 minute");

type FakeHost = {
  /** Answers the pings sent so far, saying whether its inspector is open. */
  answerPings: (inspecting?: boolean) => void;
  /** Answers hello, as run `asRun`, saying when its process started and its script loaded. */
  answerHello: (
    asRun?: number,
    times?: { loadedAt: number; processStartedAt: number },
  ) => void;
  answerStart: () => void;
  /** CPU it uses while its pings go unanswered, as a share of one core: a whole one unless told. */
  cpuShare: number | undefined;
  end: (end: HostEnd) => void;
  /** Answers the start with the failure the workspace met. */
  failStart: (message: string) => void;
  killed: boolean;
  /** Tells main what its watchdog wrote about its held thread. */
  note: (note: HostWatchdogNote) => void;
  refuseHello: (code: number) => void;
  run: number;
  sent: HostRequest[];
};

/** Hosts that do only what each test tells them, one per start. */
function fakeHosts() {
  const started: FakeHost[] = [];
  const runs: string[] = [];
  const startedRuns: SupervisedRun<ReturnType<typeof connect>>[] = [];
  const logged: string[] = [];
  /** How many times the computer went to sleep, as the supervisor reads it. */
  let sleeps = 0;
  /** The CPU time the last host was told to have used, and when that was read. */
  let cpuSeconds = 0;
  let cpuReadAt = performance.now();
  const connect = ({ nonce, run }: { nonce: string; run: number }) => {
    const pid = 100 + started.length;
    let onEnd: (end: HostEnd) => void = () => undefined;
    let onMessage: (message: HostResponse) => void = () => undefined;
    let onNote: (note: HostWatchdogNote) => void = () => undefined;
    const hello = () => {
      const request = host.sent.find(({ method }) => method === "hello");
      if (!request) {
        throw new Error("No hello was sent");
      }
      return request;
    };
    const answered = new Set<HostRequest["id"]>();
    const answerEach = (method: HostRequest["method"], result: unknown) => {
      for (const request of host.sent) {
        if (request.method === method && !answered.has(request.id)) {
          answered.add(request.id);
          onMessage({ id: request.id, jsonrpc: "2.0", result });
        }
      }
    };
    const host: FakeHost = {
      answerHello: (
        asRun = run,
        times = { loadedAt: Date.now(), processStartedAt: Date.now() },
      ) => {
        onMessage({
          id: hello().id,
          jsonrpc: "2.0",
          result: {
            build: "1.0.0",
            nonce,
            pid,
            protocolVersion: HOST_PROTOCOL_VERSION,
            run: asRun,
            ...times,
          },
        });
      },
      answerPings: (inspecting = false) => {
        answerEach("ping", {
          eventLoopDelayMaxMs: 3,
          heapUsedBytes: 1024,
          inspecting,
        });
      },
      answerStart: () => {
        answerEach("start", null);
      },
      end: (end) => {
        onEnd(end);
      },
      failStart: (message) => {
        const request = host.sent.find(({ method }) => method === "start");
        if (!request) {
          throw new Error("No start was sent");
        }
        onMessage({
          error: {
            code: HOST_ERROR.startFailed,
            data: { type: "Error", value: message },
            message: "The workspace did not start",
          },
          id: request.id,
          jsonrpc: "2.0",
        });
      },
      cpuShare: 1,
      killed: false,
      note: (note) => {
        onNote(note);
      },
      refuseHello: (code) => {
        onMessage({
          error: { code, message: "refused" },
          id: hello().id,
          jsonrpc: "2.0",
        });
      },
      run,
      sent: [],
    };
    started.push(host);
    return {
      forkedAt: Date.now(),
      kill: () => {
        host.killed = true;
      },
      onEnd: (listener: (end: HostEnd) => void) => {
        onEnd = listener;
      },
      onMessage: (listener: (message: HostResponse) => void) => {
        onMessage = listener;
      },
      onWatchdogNote: (listener: (note: HostWatchdogNote) => void) => {
        onNote = listener;
      },
      pid,
      send: (request: HostRequest) => {
        host.sent.push(request);
      },
    };
  };
  const supervisor = new HostSupervisor({
    build: "1.0.0",
    connect,
    cpuSeconds: (pid) => {
      const share = started[pid - 100]?.cpuShare;
      if (share === undefined) {
        return undefined;
      }
      cpuSeconds += (share * (performance.now() - cpuReadAt)) / 1000;
      cpuReadAt = performance.now();
      return cpuSeconds;
    },
    log: {
      info: (line: string) => {
        logged.push(line);
      },
      warn: () => undefined,
    },
    runs: {
      ended: ({ next, reason, run }: SupervisedEnd) => {
        runs.push(`end ${run} ${reason} ${next}`);
      },
      started: (run) => {
        runs.push(`run ${run.run}`);
        startedRuns.push(run);
      },
    },
    sleeps: () => sleeps,
  });
  const last = () => {
    const host = started.at(-1);
    if (!host) {
      throw new Error("No host was started");
    }
    return host;
  };
  /** Starts the workspace in the last host, as main does once it has linked a run. */
  const startWorkspace = () => {
    const run = startedRuns.at(-1);
    if (!run) {
      throw new Error("No host answered hello");
    }
    return run.start();
  };
  /** The computer goes to sleep, as `powerMonitor`'s `suspend` says. */
  const sleep = () => {
    sleeps += 1;
  };
  return { last, logged, runs, sleep, started, startWorkspace, supervisor };
}

/**
 * Lets the started host's pings go unanswered until the heartbeat kills it,
 * or 10 minutes pass, and answers how long the first went unanswered.
 */
function leavePingsUnanswered(host: FakeHost): string {
  vi.advanceTimersByTime(ms("5 seconds"));
  let tick = 0;
  for (; tick < 120 && !host.killed; tick++) {
    vi.advanceTimersByTime(ms("5 seconds"));
  }
  return host.killed ? ms(tick * ms("5 seconds")) : "never";
}

/** A host started and answering, its workspace started: where the heartbeat begins. */
async function startedHost() {
  const hosts = fakeHosts();
  hosts.supervisor.start();
  hosts.last().answerHello();
  const starting = hosts.startWorkspace();
  hosts.last().answerStart();
  await starting;
  return hosts;
}

const crashed: HostEnd = { exitCode: null, reason: "crashed" };

describe("the workspace host's supervisor", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("logs how much of the wait for hello the host's process took to start and to load", () => {
    const { last, logged, supervisor } = fakeHosts();
    const forkedAt = Date.now();
    supervisor.start();
    vi.advanceTimersByTime(600);
    last().answerHello(undefined, {
      loadedAt: forkedAt + 540,
      processStartedAt: forkedAt + 40,
    });
    expect(logged).toContain(
      `Workspace process 100 answered hello in 600ms as run 1 (protocol ${HOST_PROTOCOL_VERSION}, build 1.0.0): its process started 40ms after the fork, loaded its script in 500ms and answered 60ms later`,
    );
  });

  it("starts a host that keeps ending again at most HOST_RESTART_LIMIT times in a row", () => {
    const { last, started, supervisor } = fakeHosts();
    supervisor.start();
    for (let restart = 1; restart <= HOST_RESTART_LIMIT; restart++) {
      last().answerHello();
      last().end(crashed);
      vi.advanceTimersToNextTimer();
      expect(started).toHaveLength(restart + 1);
    }
    last().answerHello();
    last().end(crashed);
    vi.advanceTimersByTime(PAST_EVERY_DELAY);
    expect(started).toHaveLength(HOST_RESTART_LIMIT + 1);
  });

  it("stops starting a host that keeps ending, however long each one ran", () => {
    const { last, started, supervisor } = fakeHosts();
    supervisor.start();
    for (let host = 0; host <= HOST_RESTART_LIMIT + 1; host++) {
      last().answerHello();
      vi.advanceTimersByTime(ms("6 minutes"));
      last().end(crashed);
      vi.advanceTimersToNextTimer();
    }
    expect(started).toHaveLength(HOST_RESTART_LIMIT + 1);
  });

  it("no longer counts an end an hour old", () => {
    const { last, started, supervisor } = fakeHosts();
    supervisor.start();
    for (let host = 0; host <= HOST_RESTART_LIMIT + 1; host++) {
      last().answerHello();
      vi.advanceTimersByTime(ms("61 minutes"));
      last().end(crashed);
      vi.advanceTimersToNextTimer();
    }
    expect(started).toHaveLength(HOST_RESTART_LIMIT + 3);
  });

  it("starts each host as the next run, and tells each run and its end once, in order", () => {
    const { last, runs, started, supervisor } = fakeHosts();
    supervisor.start();
    // A host that never answers hello is a run with no start to tell.
    vi.advanceTimersByTime(HOST_HELLO_WAIT_MS);
    last().end({ exitCode: null, reason: "killed" });
    vi.advanceTimersToNextTimer();
    last().answerHello();
    last().end(crashed);
    vi.advanceTimersToNextTimer();
    last().answerHello();
    void supervisor.stop();
    last().end({ exitCode: 0, reason: "clean-exit" });
    expect(started.map(({ run }) => run)).toEqual([1, 2, 3]);
    expect(runs).toEqual([
      "end 1 hello-timeout start-again",
      "run 2",
      "end 2 crashed start-again",
      "run 3",
      "end 3 clean-exit quit",
    ]);
  });

  it("starts no run once the quit has begun, a restart already waiting included", () => {
    const { last, runs, started, supervisor } = fakeHosts();
    supervisor.start();
    last().answerHello();
    last().end(crashed);
    supervisor.quitting();
    vi.advanceTimersByTime(PAST_EVERY_DELAY);
    expect(started).toHaveLength(1);

    const second = fakeHosts();
    second.supervisor.start();
    second.last().answerHello();
    void second.startWorkspace();
    second.last().answerStart();
    second.supervisor.quitting();
    expect(second.last().killed).toBe(false);
    second.last().end(crashed);
    vi.advanceTimersByTime(PAST_EVERY_DELAY);
    expect(second.started).toHaveLength(1);
    expect([...runs, ...second.runs]).toEqual([
      "run 1",
      "end 1 crashed start-again",
      "run 1",
      "end 1 crashed quit",
    ]);
  });

  it("ends a host that had not answered hello as the quit began, and starts no run on it", () => {
    const { last, runs, supervisor } = fakeHosts();
    supervisor.start();
    supervisor.quitting();
    expect(last().killed).toBe(true);
    last().answerHello();
    last().end({ exitCode: 0, reason: "killed" });
    expect(runs).toEqual(["end 1 quit quit"]);
  });

  it("ends a host still starting its workspace as the quit began, so its start is never told", async () => {
    const { last, runs, startWorkspace, supervisor } = fakeHosts();
    supervisor.start();
    last().answerHello();
    const start = startWorkspace();
    supervisor.quitting();
    expect(last().killed).toBe(true);

    last().answerStart();
    last().end({ exitCode: 0, reason: "killed" });
    await expect(start).rejects.toThrow("ended before it started");
    expect(runs).toEqual(["run 1", "end 1 quit quit"]);
  });

  it("tells the last end that no other host follows", () => {
    const { last, runs, supervisor } = fakeHosts();
    supervisor.start();
    for (let host = 0; host <= HOST_RESTART_LIMIT; host++) {
      last().answerHello();
      last().end(crashed);
      vi.advanceTimersToNextTimer();
    }
    expect(runs.at(-1)).toBe(`end ${HOST_RESTART_LIMIT + 1} crashed none`);
  });

  it("ends a host that answers hello as another run, and never starts one again", () => {
    const { last, runs, started, supervisor } = fakeHosts();
    supervisor.start();
    last().answerHello(7);
    expect(last().killed).toBe(true);
    last().end({ exitCode: null, reason: "killed" });
    vi.advanceTimersByTime(PAST_EVERY_DELAY);
    expect(started).toHaveLength(1);
    expect(runs).toEqual(["end 1 protocol-mismatch none"]);
  });

  it("kills a started host that answers no ping for 30 s, and starts the next run", async () => {
    const { last, runs, started } = await startedHost();
    // It answers for a while, then stops.
    for (let ping = 0; ping < 4; ping++) {
      vi.advanceTimersByTime(ms("5 seconds"));
      last().answerPings();
    }
    vi.advanceTimersByTime(ms("5 seconds"));
    vi.advanceTimersByTime(ms("30 seconds") - 1);
    expect(last().killed).toBe(false);
    vi.advanceTimersByTime(1);
    expect(last().killed).toBe(true);
    last().end({ exitCode: null, reason: "killed" });
    vi.advanceTimersByTime(PAST_EVERY_DELAY);
    expect(started.map(({ run }) => run)).toEqual([1, 2]);
    expect(runs).toEqual(["run 1", "end 1 unresponsive start-again"]);
  });

  it("leaves a host that only waits 5 minutes, and counts no such kill toward the restart limit", async () => {
    const { last, runs, startWorkspace } = await startedHost();
    for (let kill = 0; kill <= HOST_RESTART_LIMIT; kill++) {
      last().cpuShare = 0.02;
      expect(leavePingsUnanswered(last())).toBe("5m");
      last().end({ exitCode: null, reason: "killed" });
      expect(runs.at(-1)).toBe(`end ${kill + 1} waited-too-long start-again`);
      vi.advanceTimersByTime(ms("1 second"));
      last().answerHello();
      const starting = startWorkspace();
      last().answerStart();
      await starting;
    }
    expect(leavePingsUnanswered(last())).toBe("30s");
    last().end({ exitCode: null, reason: "killed" });
    expect(runs.at(-1)).toBe(
      `end ${HOST_RESTART_LIMIT + 2} unresponsive start-again`,
    );
  });

  it("kills a host that waited and then stuck in a loop once it was busy for 30 s", async () => {
    const { last } = await startedHost();
    last().cpuShare = 0;
    vi.advanceTimersByTime(ms("1 minute"));
    expect(last().killed).toBe(false);
    last().cpuShare = 0.5;
    // One of the six was the first unanswered, which has nothing to measure from.
    vi.advanceTimersByTime(ms("25 seconds") - 1);
    expect(last().killed).toBe(false);
    vi.advanceTimersByTime(1);
    expect(last().killed).toBe(true);
  });

  it("starts the count again for a host that answered after a busy stretch", async () => {
    const { last } = await startedHost();
    vi.advanceTimersByTime(ms("25 seconds"));
    last().answerPings();
    expect(leavePingsUnanswered(last())).toBe("30s");
  });

  it("kills a host at 30 s where the system does not say what CPU it used", async () => {
    const { last } = await startedHost();
    last().cpuShare = undefined;
    expect(leavePingsUnanswered(last())).toBe("30s");
  });

  it("pings no host before its workspace has started", () => {
    const { last, startWorkspace, supervisor } = fakeHosts();
    supervisor.start();
    last().answerHello();
    void startWorkspace();
    vi.advanceTimersByTime(HOST_START_WAIT_MS - 1);
    expect(last().sent.map(({ method }) => method)).toEqual(["hello", "start"]);
    expect(last().killed).toBe(false);
  });

  it("kills a host whose workspace does not start in time, and starts no other", async () => {
    const { last, runs, started, startWorkspace, supervisor } = fakeHosts();
    supervisor.start();
    last().answerHello();
    const starting = startWorkspace();
    vi.advanceTimersByTime(HOST_START_WAIT_MS - 1);
    expect(last().killed).toBe(false);
    vi.advanceTimersByTime(1);

    await expect(starting).rejects.toThrow("did not start in 2m");
    expect(last().killed).toBe(true);
    last().end({ exitCode: null, reason: "killed" });
    vi.advanceTimersByTime(PAST_EVERY_DELAY);
    expect(started).toHaveLength(1);
    expect(runs).toEqual(["run 1", "end 1 start-timeout none"]);
  });

  it("waits again for hello and for the start where the computer slept through the wait", async () => {
    const { last, sleep, startWorkspace, supervisor } = fakeHosts();
    supervisor.start();
    sleep();
    vi.advanceTimersByTime(HOST_HELLO_WAIT_MS);
    expect(last().killed).toBe(false);
    last().answerHello();
    const starting = startWorkspace();
    sleep();
    vi.advanceTimersByTime(HOST_START_WAIT_MS);
    expect(last().killed).toBe(false);
    vi.advanceTimersByTime(HOST_START_WAIT_MS);
    expect(last().killed).toBe(true);
    await expect(starting).rejects.toThrow("did not start in 2m");
  });

  it("kills a host whose workspace failed to start, and starts no other", async () => {
    const { last, runs, started, startWorkspace, supervisor } = fakeHosts();
    supervisor.start();
    last().answerHello();
    const starting = startWorkspace();
    last().failStart("The chat index could not be read");

    await expect(starting).rejects.toMatchObject({
      cause: { value: "The chat index could not be read" },
      message: "The workspace did not start",
    });
    expect(last().killed).toBe(true);
    last().end({ exitCode: null, reason: "killed" });
    vi.advanceTimersByTime(PAST_EVERY_DELAY);
    expect(started).toHaveLength(1);
    expect(runs).toEqual(["run 1", "end 1 start-failed none"]);
    // Ended, so no ping is ever sent.
    expect(last().sent.map(({ method }) => method)).toEqual(["hello", "start"]);
  });

  it("gives up on the running host: ends it, and starts no other", () => {
    const { last, runs, started, supervisor } = fakeHosts();
    supervisor.start();
    last().answerHello();

    supervisor.giveUp("link-failed", "could not be linked");
    expect(last().killed).toBe(true);
    last().end({ exitCode: null, reason: "killed" });
    vi.advanceTimersByTime(PAST_EVERY_DELAY);
    expect(started).toHaveLength(1);
    expect(runs).toEqual(["run 1", "end 1 link-failed none"]);
  });

  it("gives up between runs: starts no next one, and tells the last end again as followed by none", () => {
    const { last, runs, started, supervisor } = fakeHosts();
    supervisor.start();
    last().answerHello();
    last().end(crashed);

    supervisor.giveUp("link-timeout", "linked no run in time");
    vi.advanceTimersByTime(PAST_EVERY_DELAY);
    expect(started).toHaveLength(1);
    expect(runs).toEqual([
      "run 1",
      "end 1 crashed start-again",
      "end 1 link-timeout none",
    ]);
  });

  it("starts a host it stopped starting afresh, its earlier ends counted toward no limit, and never beside a running one", () => {
    const { last, runs, started, supervisor } = fakeHosts();
    supervisor.start();
    for (let host = 0; host <= HOST_RESTART_LIMIT; host++) {
      last().answerHello();
      last().end(crashed);
      vi.advanceTimersToNextTimer();
    }
    expect(runs.at(-1)).toBe(`end ${HOST_RESTART_LIMIT + 1} crashed none`);

    supervisor.startAfresh();
    expect(started).toHaveLength(HOST_RESTART_LIMIT + 2);
    supervisor.startAfresh();
    expect(started).toHaveLength(HOST_RESTART_LIMIT + 2);

    for (let restart = 1; restart <= HOST_RESTART_LIMIT; restart++) {
      last().answerHello();
      last().end(crashed);
      vi.advanceTimersToNextTimer();
    }
    expect(started).toHaveLength(2 * HOST_RESTART_LIMIT + 2);

    last().answerHello();
    void supervisor.stop();
    last().end({ exitCode: 0, reason: "clean-exit" });
    supervisor.startAfresh();
    expect(started).toHaveLength(2 * HOST_RESTART_LIMIT + 2);
  });

  it("counts no unanswered ping while the host's inspector is open", async () => {
    const { last } = await startedHost();
    vi.advanceTimersByTime(ms("5 seconds"));
    last().answerPings(true);
    vi.advanceTimersByTime(ms("5 minutes"));
    expect(last().killed).toBe(false);
  });

  it("counts no unanswered ping once the host's watchdog says its held thread's inspector is open", async () => {
    const { last } = await startedHost();
    vi.advanceTimersByTime(ms("5 seconds"));
    last().answerPings();
    // Its inspector opened, and a breakpoint held it before the next ping.
    vi.advanceTimersByTime(ms("10 seconds"));
    last().note({ heldMs: 5_000, inspecting: true });
    leavePingsUnanswered(last());
    expect(last().killed).toBe(false);

    // The debugger let go, and the thread is held again.
    last().note({ heldMs: 5_000, inspecting: false });
    leavePingsUnanswered(last());
    expect(last().killed).toBe(true);
  });

  it("tells a host the crash seam ended as ended by the seam, and starts the next run however often", async () => {
    const { last, runs, started, supervisor } = await startedHost();
    for (let crash = 1; crash <= HOST_RESTART_LIMIT + 1; crash++) {
      supervisor.markSeam("crashed-by-seam");
      last().end(crashed);
      vi.advanceTimersByTime(ms("1 second"));
      last().answerHello();
    }
    // Then a crash of its own, which counts.
    last().end(crashed);
    vi.advanceTimersByTime(ms("1 second"));

    expect(started).toHaveLength(HOST_RESTART_LIMIT + 3);
    expect(runs.filter((run) => run.startsWith("end"))).toEqual([
      "end 1 crashed-by-seam start-again",
      "end 2 crashed-by-seam start-again",
      "end 3 crashed-by-seam start-again",
      "end 4 crashed-by-seam start-again",
      "end 5 crashed start-again",
    ]);
  });

  it("tells a host the heartbeat killed during the hold seam as held by the seam, and one after it as unresponsive", async () => {
    const { last, runs, startWorkspace, supervisor } = await startedHost();
    const done = supervisor.markSeam("held-by-seam");
    leavePingsUnanswered(last());
    done();
    last().end({ exitCode: null, reason: "killed" });
    vi.advanceTimersByTime(ms("1 second"));
    last().answerHello();
    const starting = startWorkspace();
    last().answerStart();
    await starting;
    supervisor.markSeam("held-by-seam")();
    leavePingsUnanswered(last());
    last().end({ exitCode: null, reason: "killed" });

    expect(runs.filter((run) => run.startsWith("end"))).toEqual([
      "end 1 held-by-seam start-again",
      "end 2 unresponsive start-again",
    ]);
  });

  it("counts a computer's sleep as one unanswered ping, not the time it slept", async () => {
    const { last } = await startedHost();
    vi.advanceTimersByTime(ms("5 seconds"));
    last().answerPings();
    vi.advanceTimersByTime(ms("5 seconds"));
    // Asleep for an hour: the clock moves on and no timer runs.
    vi.setSystemTime(Date.now() + ms("1 hour"));
    vi.advanceTimersByTime(ms("5 seconds"));
    last().answerPings();
    vi.advanceTimersByTime(ms("5 seconds"));
    expect(last().killed).toBe(false);
  });

  it("refuses the start of a host that ended before answering it", async () => {
    const { last, startWorkspace, supervisor } = fakeHosts();
    supervisor.start();
    last().answerHello();
    const starting = startWorkspace();
    last().end(crashed);
    await expect(starting).rejects.toThrow("ended before it started");
  });

  it.each<[string, (host: FakeHost) => void]>([
    [
      "Chromium could not launch it",
      (host) => {
        host.end({ exitCode: 1, reason: "launch-failed" });
      },
    ],
    [
      "it could not read its start",
      (host) => {
        host.end({ exitCode: HOST_BAD_START_EXIT_CODE, reason: "exited" });
      },
    ],
    [
      "it speaks another protocol version",
      (host) => {
        host.refuseHello(HOST_ERROR.protocolMismatch);
        expect(host.killed).toBe(true);
        host.end({ exitCode: null, reason: "killed" });
      },
    ],
    [
      "it is another build than main",
      (host) => {
        host.refuseHello(HOST_ERROR.buildMismatch);
        expect(host.killed).toBe(true);
        host.end({ exitCode: null, reason: "killed" });
      },
    ],
  ])("never starts a host again after %s", (_, endHost) => {
    const { last, started, supervisor } = fakeHosts();
    supervisor.start();
    endHost(last());
    vi.advanceTimersByTime(PAST_EVERY_DELAY);
    expect(started).toHaveLength(1);
  });

  it("kills a host that does not answer hello, and starts another", () => {
    const { last, started, supervisor } = fakeHosts();
    supervisor.start();
    vi.advanceTimersByTime(HOST_HELLO_WAIT_MS);
    expect(last().killed).toBe(true);
    last().end({ exitCode: null, reason: "killed" });
    vi.advanceTimersByTime(PAST_EVERY_DELAY);
    expect(started).toHaveLength(2);
  });

  it("asks the host to shut down at the quit, and kills it only once the wait runs out", async () => {
    const { last, started, supervisor } = fakeHosts();
    supervisor.start();
    last().answerHello();
    const stopped = supervisor.stop(ms("1 second"));
    expect(last().sent.at(-1)?.method).toBe("shutdown");
    vi.advanceTimersByTime(ms("1 second") - 1);
    expect(last().killed).toBe(false);
    vi.advanceTimersByTime(1);
    await stopped;
    expect(last().killed).toBe(true);
    last().end({ exitCode: null, reason: "killed" });
    vi.advanceTimersByTime(PAST_EVERY_DELAY);
    expect(started).toHaveLength(1);
  });

  it("leaves a host that exits within the wait to exit, and starts no other", async () => {
    const { last, started, supervisor } = fakeHosts();
    supervisor.start();
    last().answerHello();
    const stopped = supervisor.stop(ms("1 second"));
    last().end({ exitCode: 0, reason: "clean-exit" });
    await stopped;
    vi.advanceTimersByTime(PAST_EVERY_DELAY);
    expect(last().killed).toBe(false);
    expect(started).toHaveLength(1);
  });
});

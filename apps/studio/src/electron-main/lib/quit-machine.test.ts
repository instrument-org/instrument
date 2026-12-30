import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createActor, fromPromise } from "xstate";

import {
  BROWSER_SESSIONS_CLOSE_MS,
  PAGES_CLOSE_MS,
  quitMachine,
} from "./quit-machine";

const AGENTS_STOP_MS = 6000;
const TEARDOWN_MS = 10_000;

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, reject, resolve };
}

function createHarness({
  approve = () => Promise.resolve(true),
  closeBrowserSessions = () => Promise.resolve(),
  closePages = () => Promise.resolve(),
  finishWindows = () => Promise.resolve(),
  stopAgents = () => Promise.resolve(),
  stopServices = () => Promise.resolve(),
}: {
  approve?: () => Promise<boolean>;
  closeBrowserSessions?: () => Promise<void>;
  closePages?: () => Promise<void>;
  finishWindows?: () => Promise<void>;
  stopAgents?: () => Promise<void>;
  stopServices?: () => Promise<void>;
} = {}) {
  const calls: string[] = [];
  let hostRestartsStopped = 0;
  let draftsSaved = 0;
  const approveSpy = vi.fn(approve);
  const stopServicesSpy = vi.fn(stopServices);
  const actor = createActor(
    quitMachine.provide({
      actions: {
        exit: () => calls.push("exit"),
        reportAgentsStopTimeout: () => calls.push("agents timed out"),
        reportBrowserSessionsTimeout: () =>
          calls.push("browser sessions timed out"),
        reveal: () => calls.push("reveal"),
        saveDrafts: () => {
          draftsSaved += 1;
        },
        stopHostRestarts: () => {
          hostRestartsStopped += 1;
        },
        teardownBrowserViews: () => calls.push("teardown browser views"),
      },
      actors: {
        approve: fromPromise(approveSpy),
        closeBrowserSessions: fromPromise(closeBrowserSessions),
        closePages: fromPromise(closePages),
        finishWindows: fromPromise(finishWindows),
        stopAgents: fromPromise(stopAgents),
        stopServices: fromPromise(stopServicesSpy),
      },
      delays: { agentsStop: AGENTS_STOP_MS, teardown: TEARDOWN_MS },
    }),
  ).start();
  return {
    actor,
    approve: approveSpy,
    calls,
    draftsSaved: () => draftsSaved,
    hostRestartsStopped: () => hostRestartsStopped,
    send: (
      type:
        | "approvalRequested"
        | "approvalWithdrawn"
        | "quitRequested"
        | "unattendedQuitRequested",
    ) => {
      actor.send({ type });
    },
    stopServices: stopServicesSpy,
    value: () => actor.getSnapshot().value,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("quit machine", () => {
  it("asks, tears down, and exits on one quit", async () => {
    const h = createHarness();
    h.send("quitRequested");
    await vi.runAllTimersAsync();

    expect(h.calls).toEqual(["teardown browser views", "exit"]);
    expect(h.actor.getSnapshot().status).toBe("done");
  });

  it("saves the drafts before a logout's teardown waits on anything, and again once the windows have finished", async () => {
    const windows = deferred();
    const h = createHarness({
      finishWindows: () => windows.promise,
      stopAgents: () => new Promise(() => undefined),
    });

    h.send("unattendedQuitRequested");
    expect(h.draftsSaved()).toBe(1);

    windows.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.draftsSaved()).toBe(2);
  });

  it("asks once and latches, so a window close and before-quit share one answer", async () => {
    const h = createHarness();
    h.send("approvalRequested");
    await vi.advanceTimersByTimeAsync(0);
    expect(h.value()).toBe("approved");

    h.send("approvalRequested");
    h.send("quitRequested");
    await vi.runAllTimersAsync();

    expect(h.approve).toHaveBeenCalledOnce();
    expect(h.calls).toContain("exit");
  });

  it("shares one prompt between a window close and a before-quit that overlap", async () => {
    const answer = deferred<boolean>();
    const h = createHarness({ approve: () => answer.promise });
    h.send("approvalRequested");
    h.send("quitRequested");
    answer.resolve(true);
    await vi.runAllTimersAsync();

    expect(h.approve).toHaveBeenCalledOnce();
    expect(h.calls).toContain("exit");
  });

  it("returns to idle on a cancel and reveals a window for a canceled quit", async () => {
    const h = createHarness({
      approve: vi
        .fn<() => Promise<boolean>>()
        .mockResolvedValueOnce(false)
        .mockResolvedValue(true),
    });
    h.send("quitRequested");
    await vi.advanceTimersByTimeAsync(0);

    expect(h.value()).toBe("idle");
    expect(h.calls).toEqual(["reveal"]);

    h.send("quitRequested");
    await vi.runAllTimersAsync();
    expect(h.approve).toHaveBeenCalledTimes(2);
    expect(h.calls).toContain("exit");
  });

  it("asks again once an approval is withdrawn", async () => {
    const h = createHarness();
    h.send("approvalRequested");
    await vi.advanceTimersByTimeAsync(0);
    expect(h.value()).toBe("approved");

    h.send("approvalWithdrawn");
    expect(h.value()).toBe("idle");

    h.send("quitRequested");
    await vi.runAllTimersAsync();
    expect(h.approve).toHaveBeenCalledTimes(2);
    expect(h.calls).toContain("exit");
  });

  it("does not reveal a window when only approval was asked", async () => {
    const h = createHarness({ approve: () => Promise.resolve(false) });
    h.send("approvalRequested");
    await vi.advanceTimersByTimeAsync(0);

    expect(h.value()).toBe("idle");
    expect(h.calls).toEqual([]);
  });

  it("fails open when the prompt throws", async () => {
    const h = createHarness({
      approve: () => Promise.reject(new Error("no dialog")),
    });
    h.send("approvalRequested");
    await vi.advanceTimersByTimeAsync(0);

    expect(h.actor.getSnapshot().hasTag("approved")).toBe(true);
  });

  it("tears down without asking on a quit no one asked for in the app", async () => {
    const h = createHarness();
    h.send("unattendedQuitRequested");
    // The before-quit that the same signal or shutdown goes on to raise.
    h.send("quitRequested");
    await vi.runAllTimersAsync();

    expect(h.approve).not.toHaveBeenCalled();
    expect(h.stopServices).toHaveBeenCalledOnce();
    expect(h.calls).toEqual(["teardown browser views", "exit"]);
  });

  it("stops waiting on a prompt already open when the quit turns unattended", async () => {
    const h = createHarness({ approve: () => new Promise(() => {}) });
    h.send("quitRequested");
    await vi.advanceTimersByTimeAsync(0);
    expect(h.value()).toBe("approving");

    h.send("unattendedQuitRequested");
    await vi.runAllTimersAsync();

    expect(h.calls).toEqual(["teardown browser views", "exit"]);
    expect(h.actor.getSnapshot().status).toBe("done");
  });

  it("tears down on an unattended quit after an approval that was waiting", async () => {
    const h = createHarness();
    h.send("approvalRequested");
    await vi.advanceTimersByTimeAsync(0);
    expect(h.value()).toBe("approved");

    h.send("unattendedQuitRequested");
    await vi.runAllTimersAsync();

    expect(h.calls).toContain("exit");
  });

  it("ignores a second quit during teardown", async () => {
    const services = deferred();
    const h = createHarness({ stopServices: () => services.promise });
    h.send("quitRequested");
    await vi.advanceTimersByTimeAsync(0);
    h.send("quitRequested");
    h.send("approvalRequested");
    services.resolve();
    await vi.runAllTimersAsync();

    expect(h.approve).toHaveBeenCalledOnce();
    expect(h.stopServices).toHaveBeenCalledOnce();
    expect(h.calls.filter((call) => call === "exit")).toHaveLength(1);
  });

  it("stops the workspace process's restarts as the teardown begins, and not on a canceled quit", async () => {
    const canceled = createHarness({ approve: () => Promise.resolve(false) });
    canceled.send("approvalRequested");
    await vi.runAllTimersAsync();
    expect(canceled.hostRestartsStopped()).toBe(0);

    const finishing = deferred();
    const h = createHarness({ finishWindows: () => finishing.promise });
    h.send("quitRequested");
    await vi.advanceTimersByTimeAsync(0);
    expect(h.hostRestartsStopped()).toBe(1);
    finishing.resolve();
    await vi.runAllTimersAsync();
    expect(h.hostRestartsStopped()).toBe(1);
  });

  it("has the windows finish what they put off before anything closes", async () => {
    const calls: string[] = [];
    const finishing = deferred();
    const h = createHarness({
      closeBrowserSessions: () => {
        calls.push("close browser sessions");
        return Promise.resolve();
      },
      finishWindows: () => {
        calls.push("finish windows");
        return finishing.promise;
      },
    });
    h.send("quitRequested");
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual(["finish windows"]);

    finishing.reject(new Error("a window is gone"));
    await vi.runAllTimersAsync();
    expect(calls).toEqual(["finish windows", "close browser sessions"]);
    expect(h.calls).toEqual(["teardown browser views", "exit"]);
  });

  it("stops the agents once the windows finish and before their browsers close", async () => {
    const calls: string[] = [];
    const stopping = deferred();
    const h = createHarness({
      closeBrowserSessions: () => {
        calls.push("close browser sessions");
        return Promise.resolve();
      },
      finishWindows: () => {
        calls.push("finish windows");
        return Promise.resolve();
      },
      stopAgents: () => {
        calls.push("stop agents");
        return stopping.promise;
      },
    });
    h.send("quitRequested");
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual(["finish windows", "stop agents"]);

    stopping.resolve();
    await vi.runAllTimersAsync();
    expect(calls).toEqual([
      "finish windows",
      "stop agents",
      "close browser sessions",
    ]);
    expect(h.calls).toEqual(["teardown browser views", "exit"]);
  });

  it("moves on when an agent never stops", async () => {
    const h = createHarness({ stopAgents: () => new Promise(() => {}) });
    h.send("quitRequested");
    await vi.advanceTimersByTimeAsync(AGENTS_STOP_MS - 1);
    expect(h.calls).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    expect(h.calls).toEqual([
      "agents timed out",
      "teardown browser views",
      "exit",
    ]);
  });

  it("moves on when closing browser sessions hangs", async () => {
    const h = createHarness({
      closeBrowserSessions: () => new Promise(() => {}),
    });
    h.send("quitRequested");
    await vi.advanceTimersByTimeAsync(BROWSER_SESSIONS_CLOSE_MS);

    expect(h.calls).toEqual([
      "browser sessions timed out",
      "teardown browser views",
      "exit",
    ]);
  });

  it("closes the pages after the browser sessions and before the views go", async () => {
    const calls: string[] = [];
    const closing = deferred();
    const h = createHarness({
      closeBrowserSessions: () => {
        calls.push("close browser sessions");
        return Promise.resolve();
      },
      closePages: () => {
        calls.push("close pages");
        return closing.promise;
      },
    });
    h.send("quitRequested");
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual(["close browser sessions", "close pages"]);
    expect(h.calls).toEqual([]);

    closing.resolve();
    await vi.runAllTimersAsync();
    expect(h.calls).toEqual(["teardown browser views", "exit"]);
  });

  it("moves on when a page never finishes closing", async () => {
    const h = createHarness({ closePages: () => new Promise(() => {}) });
    h.send("quitRequested");
    await vi.advanceTimersByTimeAsync(PAGES_CLOSE_MS - 1);
    expect(h.calls).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    expect(h.calls).toEqual(["teardown browser views", "exit"]);
  });

  it("still exits on the deadline when the services hang", async () => {
    const h = createHarness({
      stopServices: () => new Promise<void>(() => {}),
    });
    h.send("quitRequested");
    await vi.advanceTimersByTimeAsync(TEARDOWN_MS - 1);
    expect(h.calls).not.toContain("exit");

    await vi.advanceTimersByTimeAsync(1);
    expect(h.calls).toContain("exit");
  });

  it("goes on when a teardown step fails", async () => {
    const h = createHarness({
      closeBrowserSessions: () => Promise.reject(new Error("boom")),
      stopServices: () => Promise.reject(new Error("boom")),
    });
    h.send("quitRequested");
    await vi.advanceTimersByTimeAsync(0);

    expect(h.calls).toEqual(["teardown browser views", "exit"]);
  });
});

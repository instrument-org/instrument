import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { holdDisplays, tryDisplaysBy } from "./try-displays";
import { type DisplaysTrial } from "./windows-calls";

/** A change that keeps what was done with it. */
function trial(overrides: Partial<DisplaysTrial> = {}) {
  const done: string[] = [];
  return {
    done,
    trial: {
      goBack: () => done.push("back"),
      keep: () => done.push("keep"),
      start: () => done.push("start"),
      ...overrides,
    },
  };
}

describe("the process holding a change to Windows' displays", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const APP = 1;
  const SERVER = 2;

  /** One holding a change, the person's answer to give it, and how it ended. */
  function holding({ start }: Partial<DisplaysTrial> = {}) {
    const { done, trial: change } = trial(start && { start });
    const gone = new Set<number>();
    let answer: (keeps: boolean) => void = () => {};
    let asking: AbortSignal | undefined;
    const kept = holdDisplays({
      ask: (signal) => {
        asking = signal;
        return new Promise((resolve) => {
          answer = resolve;
        });
      },
      isAlive: (pid) => !gone.has(pid),
      pids: [SERVER, APP],
      trial: change,
    });
    return {
      answer: (keeps: boolean) => {
        answer(keeps);
      },
      done,
      gone,
      isAsking: () => asking?.aborted === false,
      kept,
    };
  }

  it("saves it when the person says yes", async () => {
    const { answer, done, kept } = holding();
    await vi.advanceTimersByTimeAsync(19_000);
    expect(done).toEqual(["start"]);
    answer(true);
    expect(await kept).toBe(true);
    expect(done).toEqual(["start", "keep"]);
  });

  it("takes it back when they say no", async () => {
    const { answer, done, kept } = holding();
    answer(false);
    expect(await kept).toBe(false);
    expect(done).toEqual(["start", "back"]);
  });

  it("takes it back, and the question down, when nobody answers", async () => {
    const { done, isAsking, kept } = holding();
    await vi.advanceTimersByTimeAsync(19_000);
    expect(isAsking()).toBe(true);
    await vi.advanceTimersByTimeAsync(1500);
    expect(await kept).toBe(false);
    expect(done).toEqual(["start", "back"]);
    expect(isAsking()).toBe(false);
  });

  it.each([
    ["the app", APP],
    ["the server", SERVER],
  ])("takes it back once %s is gone", async (_who, pid) => {
    const { done, gone, kept } = holding();
    await vi.advanceTimersByTimeAsync(3000);
    gone.add(pid);
    await vi.advanceTimersByTimeAsync(500);
    expect(await kept).toBe(false);
    expect(done).toEqual(["start", "back"]);
  });

  it("takes back a change Windows refused partway", async () => {
    const { done, kept } = holding({
      start: () => {
        throw new Error("Windows refused that resolution.");
      },
    });
    await expect(kept).rejects.toThrow("refused that resolution");
    expect(done).toEqual(["back"]);
  });
});

describe("tryDisplaysBy", () => {
  /** Tries a change through a process that runs `script` in place of the server's program. */
  function trying(script: string, signal?: AbortSignal) {
    const { done, trial: change } = trial();
    const kept = tryDisplaysBy(
      { args: ["-e", script, "--"], command: process.execPath },
      { appPid: process.pid, trial: () => change },
    )({ arrangement: "mirror" }, signal);
    return { done, kept };
  }

  it("leaves the displays to a process that answers", async () => {
    const yes = trying("process.exit(0)");
    expect(await yes.kept).toBe(true);
    const no = trying("process.exit(3)");
    expect(await no.kept).toBe(false);
    expect([yes.done, no.done]).toEqual([[], []]);
  });

  it("takes the change back itself when that process dies", async () => {
    const { done, kept } = trying(
      'require("node:fs").writeSync(2, "Windows refused that resolution."); process.kill(process.pid, "SIGKILL")',
    );
    await expect(kept).rejects.toThrow("Windows refused that resolution.");
    expect(done).toEqual(["back"]);
  });

  it("ends that process and takes the change back when the call is stopped", async () => {
    const stopped = new AbortController();
    const { done, kept } = trying(
      "setInterval(() => {}, 1000)",
      stopped.signal,
    );
    stopped.abort();
    await expect(kept).rejects.toThrow();
    expect(done).toEqual(["back"]);
  });
});

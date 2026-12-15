import { beforeEach, describe, expect, it, vi } from "vitest";
import { fromPromise } from "xstate";

import { quitMachine } from "./quit-machine";

const runningWork = () =>
  Promise.resolve({
    agents: 0,
    dictating: false,
    downloads: 0,
    jobs: 0,
    privateChats: 0,
  });

// The quit is module-level state, so each case gets a fresh copy.
async function loadQuit() {
  vi.resetModules();
  return import("./quit");
}

describe("requestQuitApproval", () => {
  let quit: Awaited<ReturnType<typeof loadQuit>>;

  beforeEach(async () => {
    quit = await loadQuit();
  });

  it("approves without a prompt before the quit is started", async () => {
    await expect(quit.requestQuitApproval()).resolves.toBe(true);
  });

  // Setup's first launch has no workspace, so no quit is ever started, and
  // the window's close handler loops while the two disagree.
  it("reports a close as approved before the quit is started", () => {
    expect(quit.isQuitApproved()).toBe(true);
  });

  // A renderer lost at setup's folder step is not part of a quit.
  it("reports no quit under way before the quit is started", () => {
    expect(quit.isQuitUnderWay()).toBe(false);
  });

  it.each([
    [true, true],
    [false, false],
  ])("resolves the prompt's answer %s to %s", async (answer, expected) => {
    quit.startQuit(
      quitMachine.provide({
        actors: { approve: fromPromise(() => Promise.resolve(answer)) },
      }),
      { runningWork },
    );

    await expect(quit.requestQuitApproval()).resolves.toBe(expected);
    expect(quit.isQuitApproved()).toBe(expected);
    expect(quit.isQuitUnderWay()).toBe(expected);
  });

  it("shares one prompt between overlapping requests", async () => {
    const approve = vi.fn(() => Promise.resolve(true));
    quit.startQuit(
      quitMachine.provide({ actors: { approve: fromPromise(approve) } }),
      { runningWork },
    );

    await expect(
      Promise.all([quit.requestQuitApproval(), quit.requestQuitApproval()]),
    ).resolves.toEqual([true, true]);
    await expect(quit.requestQuitApproval()).resolves.toBe(true);
    expect(approve).toHaveBeenCalledOnce();
  });
});

describe("a quit the app decides on alone", () => {
  let quit: Awaited<ReturnType<typeof loadQuit>>;

  beforeEach(async () => {
    quit = await loadQuit();
  });

  it("approves without the prompt, and a later close goes ahead", async () => {
    const approve = vi.fn(() => Promise.resolve(false));
    quit.startQuit(
      quitMachine.provide({ actors: { approve: fromPromise(approve) } }),
      { runningWork },
    );
    expect(quit.approveQuitQuietly()).toBe(true);
    await expect(quit.requestQuitApproval()).resolves.toBe(true);
    expect(approve).not.toHaveBeenCalled();

    quit.withdrawQuitApproval();
    expect(quit.isQuitApproved()).toBe(false);
  });

  it("leaves a prompt already open to the person answering it", () => {
    quit.startQuit(
      quitMachine.provide({
        actors: { approve: fromPromise(() => new Promise<boolean>(() => {})) },
      }),
      { runningWork },
    );
    void quit.requestQuitApproval();
    expect(quit.approveQuitQuietly()).toBe(false);
  });

  it.each([
    [
      "nothing running",
      { agents: 0, dictating: false, downloads: 0, jobs: 0, privateChats: 0 },
      "idle",
    ],
    [
      "an agent",
      { agents: 1, dictating: false, downloads: 0, jobs: 0, privateChats: 0 },
      "busy",
    ],
    [
      "a job",
      { agents: 0, dictating: false, downloads: 0, jobs: 2, privateChats: 0 },
      "busy",
    ],
    [
      "dictation",
      { agents: 0, dictating: true, downloads: 0, jobs: 0, privateChats: 0 },
      "busy",
    ],
    [
      "a download",
      { agents: 0, dictating: false, downloads: 1, jobs: 0, privateChats: 0 },
      "busy",
    ],
    [
      "a private chat",
      { agents: 0, dictating: false, downloads: 0, jobs: 0, privateChats: 1 },
      "busy",
    ],
  ] as const)("reads %s as %s", async (_, work, expected) => {
    quit.startQuit(quitMachine, { runningWork: () => Promise.resolve(work) });
    await expect(quit.readRunningWork()).resolves.toBe(expected);
  });

  it("reads no work before the workspace starts", async () => {
    await expect(quit.readRunningWork()).resolves.toBe("idle");
  });

  it("reads work it cannot count as unknown", async () => {
    quit.startQuit(quitMachine, {
      runningWork: () => Promise.reject(new Error("no workspace")),
    });
    await expect(quit.readRunningWork()).resolves.toBe("unknown");
  });
});

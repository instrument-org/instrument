import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fromPromise } from "xstate";

import { quitMachine } from "./quit-machine";

const appQuit = vi.hoisted(() => vi.fn());
vi.mock("electron", () => ({ app: { quit: appQuit } }));

const runningWork = () =>
  Promise.resolve({
    agents: 0,
    dictating: false,
    jobs: 0,
    scheduledRun: false,
    unsavedDrafts: false,
    unsavedFiles: false,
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

  // An install's quit closes the windows between the two.
  it("tells a quit approved from one tearing down", async () => {
    quit.startQuit(quitMachine, { runningWork });
    await quit.requestQuitApproval();
    expect(quit.isQuitTearingDown()).toBe(false);
    quit.requestQuit();
    expect(quit.isQuitTearingDown()).toBe(true);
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

describe("a wait for no quit to be under way", () => {
  it("ends once an approved quit is taken back, and never under a teardown, through its exit", async () => {
    const quit = await loadQuit();
    const exit = vi.fn();
    quit.startQuit(quitMachine.provide({ actions: { exit } }), {
      runningWork,
    });
    await quit.whenNoQuitUnderWay();

    quit.approveQuitQuietly();
    const takenBack = quit.whenNoQuitUnderWay();
    quit.withdrawQuitApproval();
    await takenBack;

    quit.approveQuitQuietly();
    const settled = vi.fn();
    void quit.whenNoQuitUnderWay().then(settled, settled);
    quit.requestQuit();
    await vi.waitFor(() => {
      expect(exit).toHaveBeenCalledOnce();
    });
    await new Promise(setImmediate);
    expect(settled).not.toHaveBeenCalled();
  });
});

describe("a quit a person starts", () => {
  let quit: Awaited<ReturnType<typeof loadQuit>>;

  beforeEach(async () => {
    quit = await loadQuit();
    appQuit.mockClear();
  });

  // Only a person's quit counts the scheduled chats it stops; a restart or
  // an update asks through the same prompt and brings them straight back.
  it("is a person's quit while its prompt asks, and a quit the app starts is not", async () => {
    const asked: boolean[] = [];
    quit.startQuit(
      quitMachine.provide({
        actors: {
          approve: fromPromise(() => {
            asked.push(quit.isQuitByPerson());
            return Promise.resolve(false);
          }),
        },
      }),
      { runningWork },
    );
    await quit.requestQuitByPerson();
    await quit.requestQuitApproval();
    expect(asked).toEqual([true, false]);
    expect(quit.isQuitByPerson()).toBe(false);
    expect(appQuit).not.toHaveBeenCalled();
  });

  it("quits once the prompt approves", async () => {
    quit.startQuit(
      quitMachine.provide({
        actors: { approve: fromPromise(() => Promise.resolve(true)) },
      }),
      { runningWork },
    );
    await quit.requestQuitByPerson();
    expect(appQuit).toHaveBeenCalledOnce();
  });
});

describe("a quit from outside the app, such as the Dock's Quit", () => {
  const platform = process.platform;
  let quit: Awaited<ReturnType<typeof loadQuit>>;
  let trayUp: typeof import("@/electron-main/tray/tray-up");
  const putAway = vi.fn<() => void>();
  const asked: boolean[] = [];

  beforeEach(async () => {
    quit = await loadQuit();
    trayUp = await import("@/electron-main/tray/tray-up");
    trayUp.setAppMenuQuit(putAway);
    putAway.mockClear();
    asked.length = 0;
    Object.defineProperty(process, "platform", { value: "darwin" });
    quit.startQuit(
      quitMachine.provide({
        actors: {
          approve: fromPromise(() => {
            asked.push(quit.isQuitByPerson());
            return Promise.resolve(false);
          }),
        },
      }),
      { runningWork },
    );
  });

  afterEach(() => {
    Object.defineProperty(process, "platform", { value: platform });
  });

  it("puts the windows away on a Mac with the icon up, as Cmd+Q does", () => {
    trayUp.setTrayUp(true);
    quit.requestQuit();
    expect(putAway).toHaveBeenCalledOnce();
    expect(asked).toEqual([]);
  });

  it("asks as a person's quit once no chat can run until a restart, with the icon up", async () => {
    trayUp.setTrayUp(true);
    trayUp.setChatsStopped(true);
    quit.requestQuit();
    await vi.waitFor(() => {
      expect(asked).toEqual([true]);
    });
    expect(putAway).not.toHaveBeenCalled();
  });

  it("asks as a person's quit with the icon off", async () => {
    trayUp.setTrayUp(false);
    quit.requestQuit();
    await vi.waitFor(() => {
      expect(asked).toEqual([true]);
    });
    expect(putAway).not.toHaveBeenCalled();
  });

  // A restart or an update approves before its quit, and a logout is
  // unattended before its `before-quit`: each really quits.
  it.each([
    [
      "approved",
      () => {
        expect(quit.approveQuitQuietly()).toBe(true);
      },
    ],
    [
      "unattended",
      () => {
        quit.requestUnattendedQuit();
      },
    ],
  ])("quits outright once %s, with the icon up", (_case, before) => {
    trayUp.setTrayUp(true);
    before();
    quit.requestQuit();
    expect(putAway).not.toHaveBeenCalled();
    expect(asked).toEqual([]);
    expect(quit.isQuitApproved()).toBe(true);
  });
});

// A logout in the launch's first moments: the start holds its `before-quit`
// and asks it again once the quit is started.
describe("an unattended quit reported before the quit is started", () => {
  const platform = process.platform;

  afterEach(() => {
    Object.defineProperty(process, "platform", { value: platform });
  });

  it("tears down without asking or putting the windows away", async () => {
    const quit = await loadQuit();
    const trayUp = await import("@/electron-main/tray/tray-up");
    const putAway = vi.fn<() => void>();
    trayUp.setAppMenuQuit(putAway);
    trayUp.setTrayUp(true);
    Object.defineProperty(process, "platform", { value: "darwin" });
    const approve = vi.fn(() => Promise.resolve(false));

    quit.requestUnattendedQuit();
    quit.startQuit(
      quitMachine.provide({ actors: { approve: fromPromise(approve) } }),
      { runningWork },
    );
    quit.requestQuit();

    expect(putAway).not.toHaveBeenCalled();
    expect(approve).not.toHaveBeenCalled();
    expect(quit.isQuitUnderWay()).toBe(true);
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
      {
        agents: 0,
        dictating: false,
        jobs: 0,
        scheduledRun: false,
        unsavedDrafts: false,
        unsavedFiles: false,
      },
      "idle",
    ],
    [
      "an agent",
      {
        agents: 1,
        dictating: false,
        jobs: 0,
        scheduledRun: false,
        unsavedDrafts: false,
        unsavedFiles: false,
      },
      "busy",
    ],
    [
      "a job",
      {
        agents: 0,
        dictating: false,
        jobs: 2,
        scheduledRun: false,
        unsavedDrafts: false,
        unsavedFiles: false,
      },
      "busy",
    ],
    [
      "dictation",
      {
        agents: 0,
        dictating: true,
        jobs: 0,
        scheduledRun: false,
        unsavedDrafts: false,
        unsavedFiles: false,
      },
      "busy",
    ],
    [
      "a draft that is not saved",
      {
        agents: 0,
        dictating: false,
        jobs: 0,
        scheduledRun: false,
        unsavedDrafts: true,
        unsavedFiles: false,
      },
      "busy",
    ],
    [
      "a file whose changes are not saved",
      {
        agents: 0,
        dictating: false,
        jobs: 0,
        scheduledRun: false,
        unsavedDrafts: false,
        unsavedFiles: true,
      },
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

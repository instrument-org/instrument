import {
  type HostClient,
  type MainState,
} from "@instrument-org/workspace/workspace-host-protocol";
import { createORPCClient } from "@orpc/client";
import ms from "ms";
import { expect, it, vi } from "vitest";

import { quitMachine } from "./quit-machine";

const { warned } = vi.hoisted(() => ({ warned: vi.fn() }));
vi.mock("electron", () => ({ app: {} }));
vi.mock("./electron-logger", () => {
  const log = { error: warned, warn: warned };
  return { createScopedLogger: () => log, logger: log };
});
vi.mock("./capture-server-exception", () => ({
  captureServerException: vi.fn(),
}));
vi.mock("./runtime-dir", () => ({
  removeFormerRuntime: () => Promise.resolve(),
}));
vi.mock("./download-speech-files", () => ({
  downloadSpeechFiles: () => Promise.resolve(),
}));

/** Lets every promise already settled run on. */
const settled = () => new Promise(setImmediate);

/** Main afresh, as a launch has it, and the runs of the host it reaches. */
async function launch() {
  vi.resetModules();
  const { LinkClosedError } =
    await import("@instrument-org/workspace/workspace-host-link");
  const { startBackgroundWork } = await import("./start-background-work");
  const { noteChatListRead } = await import("./launch-list-read");
  const { bindHostRun, noteHostStarted } =
    await import("./workspace-host-client");
  const { emitHostEnd } = await import("./workspace-host-runs");
  const quit = await import("./quit");
  quit.startQuit(quitMachine, {
    runningWork: () => Promise.reject(new Error("Not counted here")),
  });
  /** The calls each run got to start its background work with, in order. */
  const asked: string[] = [];

  /** Links and starts run `run`, which leaves the calls `unanswered` names open until it ends; answers its end. */
  const startRun = (run: number, unanswered: string[] = []) => {
    const cutOff: (() => void)[] = [];
    const client = createORPCClient<HostClient>({
      call: (path) => {
        const name = path.at(-1) ?? "";
        if (path.includes("start")) {
          asked.push(`run ${run}: ${name}`);
        }
        return name === "startRecordArrivals" || unanswered.includes(name)
          ? new Promise((_resolve, reject) => {
              cutOff.push(() => {
                reject(new LinkClosedError());
              });
            })
          : Promise.resolve(undefined);
      },
    });
    void bindHostRun({
      client,
      closed: new AbortController().signal,
      run,
      // The run here answers its first batch without reading it.
      state: {} as MainState,
    });
    noteHostStarted(run);
    return () => {
      emitHostEnd({ pid: 4242, reason: "crashed", run });
      for (const cut of cutOff) {
        cut();
      }
    };
  };
  return { asked, noteChatListRead, quit, startBackgroundWork, startRun };
}

it("prepares the skills and links soffice on the next run where the first ended under them, and warms the shell of each", async () => {
  const { asked, noteChatListRead, startBackgroundWork, startRun } =
    await launch();
  noteChatListRead();
  const end = startRun(1, ["prepareBundledSkills", "linkOfficeIfInstalled"]);
  startBackgroundWork(Promise.resolve(true));
  await settled();
  expect(asked.splice(0).toSorted()).toEqual([
    "run 1: ensurePythonBase",
    "run 1: linkOfficeIfInstalled",
    "run 1: prepareBundledSkills",
    "run 1: startRecordArrivals",
    "run 1: warmShell",
  ]);

  end();
  startRun(2);
  await settled();

  expect(asked.toSorted()).toEqual([
    "run 2: ensurePythonBase",
    "run 2: linkOfficeIfInstalled",
    "run 2: prepareBundledSkills",
    "run 2: removeUnusedSkillEnvironments",
    "run 2: startRecordArrivals",
    "run 2: warmShell",
  ]);
  expect(warned).not.toHaveBeenCalled();
});

it("waits out a quit approved as the first run starts, which may be taken back", async () => {
  const { asked, noteChatListRead, quit, startBackgroundWork, startRun } =
    await launch();
  noteChatListRead();
  quit.approveQuitQuietly();
  startRun(1);
  startBackgroundWork(Promise.resolve(true));
  await settled();
  expect(asked).toEqual([]);

  quit.withdrawQuitApproval();
  await settled();

  expect(asked).toContain("run 1: prepareBundledSkills");
});

it("waits out a quit approved while the chat list is still being read", async () => {
  const { asked, noteChatListRead, quit, startBackgroundWork, startRun } =
    await launch();
  startRun(1);
  startBackgroundWork(Promise.resolve(true));
  await settled();
  quit.approveQuitQuietly();
  noteChatListRead();
  await settled();
  expect(asked).toEqual(["run 1: startRecordArrivals"]);

  quit.withdrawQuitApproval();
  await settled();

  expect(asked).toContain("run 1: prepareBundledSkills");
});

it("leaves the disk to the first chat list, and starts anyway where no window reads one", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const read = await launch();
    read.startRun(1);
    read.startBackgroundWork(Promise.resolve(true));
    await settled();
    expect(read.asked).toEqual(["run 1: startRecordArrivals"]);
    read.noteChatListRead();
    await settled();
    expect(read.asked).toContain("run 1: prepareBundledSkills");

    const unread = await launch();
    unread.startRun(1);
    unread.startBackgroundWork(Promise.resolve(true));
    await settled();
    expect(unread.asked).toEqual(["run 1: startRecordArrivals"]);
    vi.advanceTimersByTime(ms("5 seconds"));
    await settled();
    expect(unread.asked).toContain("run 1: prepareBundledSkills");
  } finally {
    vi.useRealTimers();
  }
});

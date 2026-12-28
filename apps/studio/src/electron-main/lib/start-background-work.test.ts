import { LinkClosedError } from "@instrument-org/workspace/workspace-host-link";
import {
  type HostClient,
  type MainState,
} from "@instrument-org/workspace/workspace-host-protocol";
import { createORPCClient } from "@orpc/client";
import { expect, it, vi } from "vitest";

const { warned } = vi.hoisted(() => ({ warned: vi.fn() }));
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

const { startBackgroundWork } = await import("./start-background-work");
const { bindHostRun, noteHostStarted } =
  await import("./workspace-host-client");
const { emitHostEnd } = await import("./workspace-host-runs");

/** The calls the runs were asked to start their background work with, by run, in order. */
const asked: string[] = [];

/** Links and starts run `run`, which leaves the calls `unanswered` names open until it ends; answers its end. */
function startRun(run: number, unanswered: string[] = []): () => void {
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
}

/** Lets every promise already settled run on. */
const settled = () => new Promise(setImmediate);

it("prepares the skills and links soffice on the next run where the first ended under them", async () => {
  const end = startRun(1, ["prepareBundledSkills", "linkOfficeIfInstalled"]);
  startBackgroundWork(Promise.resolve(true));
  await settled();
  expect(asked.splice(0).toSorted()).toEqual([
    "run 1: ensurePythonBase",
    "run 1: linkOfficeIfInstalled",
    "run 1: prepareBundledSkills",
    "run 1: startRecordArrivals",
  ]);

  end();
  startRun(2);
  await settled();

  expect(asked.splice(0).toSorted()).toEqual([
    "run 2: ensurePythonBase",
    "run 2: linkOfficeIfInstalled",
    "run 2: prepareBundledSkills",
    "run 2: removeUnusedSkillEnvironments",
    "run 2: startRecordArrivals",
  ]);
  expect(warned).not.toHaveBeenCalled();
});

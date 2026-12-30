import {
  loadWorkspaceFixture,
  seedWorkspace,
} from "@instrument-org/workspace/fixture-workspaces";
import { newDeviceId } from "@instrument-org/workspace/device";
import { hostRunInThisProcess } from "@instrument-org/workspace/host-run-in-this-process";
import { LinkClosedError } from "@instrument-org/workspace/workspace-host-link";
import { type HostClient } from "@instrument-org/workspace/workspace-host-protocol";
import { workspaceLayout } from "@instrument-org/workspace/layout";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import { captureServerException } from "./capture-server-exception";
import { workspaceMachineDir } from "./get-workspace-folder";
import { resolveLaunchWorkspace, settleMachineFolders } from "./open-workspace";
import { readQuitReasons } from "./quit-reasons";
import { launchUpgrades } from "./upgrade-workspace";
import {
  upgradeWorkspace,
  projectFoldersAdopted,
} from "@instrument-org/workspace/upgrade";
import {
  againOnNextRun,
  bindHostRun,
  expectHostRuns,
  noteHostStarted,
  stopHost,
} from "./workspace-host-client";
import { runLaunchUpgrades } from "@/tests/launch-upgrades";

import { beginWorkspaceRun } from "./workspace-run";

/** The launch's upgrades as main makes them, on a run of the host. */

const userData = vi.hoisted(() => ({ dir: "" }));
/** Whether a quit is approved. */
const boot = vi.hoisted(() => ({
  quitUnderWay: false,
}));

vi.mock("electron", () => ({
  app: {
    getPath: () => userData.dir,
    getVersion: () => "0.0.0-test",
    isPackaged: false,
  },
}));
vi.mock("./electron-logger", () => {
  const log = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };
  return {
    createScopedLogger: () => log,
    logger: { ...log, scope: () => log },
  };
});
vi.mock("@/electron-main/lib/notices", () => ({
  noteStartedOver: vi.fn(),
}));
vi.mock("@/electron-main/lib/quit", () => ({
  isQuitUnderWay: () => boot.quitUnderWay,
}));
vi.mock("./capture-server-exception", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./capture-server-exception")>()),
  captureServerException: vi.fn(),
}));
const base = fs.realpathSync(
  fs.mkdtempSync(path.join(os.tmpdir(), "upgrade-workspace-")),
);
afterAll(() => {
  fs.rmSync(base, { force: true, recursive: true });
});

const DEVICE = newDeviceId();
let rootDir = "";

beforeAll(async () => {
  const userDataDir = path.join(base, "userdata");
  const home = `${userDataDir}-home`;
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  userData.dir = userDataDir;
  vi.stubEnv("INSTRUMENT_TEST_COPY", userDataDir);
  const log = { info: () => undefined, warn: () => undefined };
  await seedWorkspace({
    fixture: await loadWorkspaceFixture("documents"),
    home,
    userDataDir,
  });
  const launch = resolveLaunchWorkspace({
    log,
    pin: undefined,
    userDataDir,
  });
  if (launch.kind !== "open") {
    throw new Error(`The seeded workspace did not open: ${launch.kind}`);
  }
  const opened = settleMachineFolders({
    home,
    log,
    userDataDir,
    workspace: launch.workspace,
  });
  beginWorkspaceRun({ kind: "placed", workspace: opened });
  rootDir = opened.path;
  // A project as a build before 3.0 left it.
  fs.mkdirSync(path.join(rootDir, "Projects", "Kitchen"), { recursive: true });
  fs.writeFileSync(
    path.join(rootDir, "Projects", "Kitchen", ".instrument-project"),
    "prj_KITCHEN\n",
  );
});

const upgrade = () => runLaunchUpgrades({ deviceId: DEVICE, rootDir });

/** A copier whose look through the workspace folder is over. */
const looked = { lookedOnce: () => Promise.resolve() };

/** Links a started run of the host, numbered `run`, that answers as `client`. */
async function startRun(
  run: number,
  client: (served: HostClient) => HostClient = (served) => served,
) {
  const host = hostRunInThisProcess();
  await bindHostRun({
    client: client(host.client),
    closed: host.closed,
    run,
    // `as`: the upgrades read none of main's state.
    state: {} as never,
  });
  noteHostStarted(run);
  return host;
}

/** The projects store's lines as this device wrote them. */
const projectLines = () => {
  const file = path.join(
    workspaceLayout(rootDir).devicesDir,
    DEVICE,
    "projects.jsonl",
  );
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
};

it("adopts the projects an earlier build kept in Projects/, taking their id files away", async () => {
  await upgrade();

  expect(projectFoldersAdopted(workspaceMachineDir())).toBe(true);
  expect(fs.readdirSync(path.join(rootDir, "Projects", "Kitchen"))).toEqual([]);
  expect(projectLines()).toContain('"home":"Projects/Kitchen"');
});

it("makes no project of a folder put in Projects/ after", async () => {
  const scratch = path.join(rootDir, "Projects", "Scratch");
  fs.mkdirSync(scratch);
  const before = projectLines();

  await upgrade();

  expect(fs.readdirSync(scratch)).toEqual([]);
  expect(projectLines()).toBe(before);
});

/** `client`, its procedure at `procedure` answering with `answer`. */
function answeringAt(
  client: HostClient,
  procedure: string,
  answer: () => Promise<never>,
): HostClient {
  const wrap = <T extends object>(node: T, at: string[]): T =>
    new Proxy(node, {
      apply: (target, self, args) =>
        at.join(".") === procedure
          ? answer()
          : // `as`: oRPC's client answers every name along a path with a function.
            Reflect.apply(
              target as (...args: unknown[]) => unknown,
              self,
              args,
            ),
      get: (target, key) => {
        const child: unknown = Reflect.get(target, key);
        return typeof child === "function" && typeof key === "string"
          ? wrap(child, [...at, key])
          : child;
      },
    });
  return wrap(client, []);
}

/** The step that adopts the projects, by its path on the host. */
const ADOPT = "internal.control.bootMigrations.adoptProjectFolders";

it("makes the upgrades again on the next run where the host ended under one", async () => {
  let next: Promise<{ close: () => void }> | undefined;
  // The host crashes under the step, and the supervisor starts the next run.
  const first = await startRun(2000, (served) =>
    answeringAt(served, ADOPT, () => {
      first.close();
      next = startRun(2001);
      return Promise.reject(new LinkClosedError());
    }),
  );
  fs.writeFileSync(
    path.join(rootDir, "Projects", "Kitchen", ".instrument-project"),
    "prj_KITCHEN\n",
  );
  vi.mocked(captureServerException).mockClear();
  try {
    await againOnNextRun(() =>
      upgradeWorkspace(launchUpgrades(DEVICE, rootDir, looked)),
    );
  } finally {
    first.close();
    (await next)?.close();
  }

  expect(next).toBeDefined();
  expect(captureServerException).not.toHaveBeenCalled();
  expect(fs.readdirSync(path.join(rootDir, "Projects", "Kitchen"))).toEqual([]);
});

it("names the folder's update to a quit only while the projects are being adopted", async () => {
  /** Whether a quit asked under the step names the update. */
  const named: boolean[] = [];
  const host = await startRun(3000, (served) =>
    answeringAt(served, ADOPT, async () => {
      const reasons = await readQuitReasons(
        { byPerson: true },
        () => undefined,
      );
      named.push(reasons.some((reason) => reason.kind === "updating"));
      throw new Error("the step failed");
    }),
  );
  const adopted = path.join(workspaceMachineDir(), "project-folders.json");
  const file = fs.readFileSync(adopted);
  try {
    // A launch after the one that adopted them, whose step only looks.
    await upgradeWorkspace(launchUpgrades(DEVICE, rootDir, looked));
    fs.rmSync(adopted);
    await upgradeWorkspace(launchUpgrades(DEVICE, rootDir, looked));
  } finally {
    fs.writeFileSync(adopted, file);
    host.close();
  }

  expect(named).toEqual([false, true]);
});

// Last: it stops the host for good, as a quit's exit does.
it("runs no step after a quit approved during the upgrades, and reports none", async () => {
  const asked: string[] = [];
  const note = (at: string, answer: () => Promise<never>) => () => {
    asked.push(at);
    return answer();
  };
  // Quit Anyway as the projects are looked at: the quit's teardown stops the
  // host under the step, and its exit stops main reaching one.
  const host = await startRun(1000, (served) =>
    answeringAt(
      answeringAt(
        served,
        ADOPT,
        note("adopt", () => {
          boot.quitUnderWay = true;
          host.close();
          stopHost();
          return Promise.reject(new LinkClosedError());
        }),
      ),
      "internal.control.bootMigrations.restoreProjectNames",
      note("restore", () => Promise.reject(new Error("asked after a quit"))),
    ),
  );
  vi.mocked(captureServerException).mockClear();
  try {
    await upgradeWorkspace(launchUpgrades(DEVICE, rootDir, looked));
  } finally {
    boot.quitUnderWay = false;
    expectHostRuns();
  }

  expect(asked).toEqual(["adopt"]);
  expect(captureServerException).not.toHaveBeenCalled();
});

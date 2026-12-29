import {
  type CaptureContext,
  WORKSPACE_MACHINE_ENTRIES,
} from "@instrument-org/shared";
import ms from "ms";
import fs from "node:fs";
import path from "node:path";
import { MessageChannel } from "node:worker_threads";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { type Copier, runCopier } from "../local-records/copier";
import {
  type CopierConnection,
  CopierClient,
} from "../local-records/copier-client";
import { channelPair } from "../local-records/copier-protocol";
import { localRecordsLayout } from "../local-records/local-layout";
import { newDeviceId } from "../records/device-id";
import { noteMovesAhead } from "../rewrite-stored-paths";
import { workspaceLayout } from "../workspace-layout";
import { WorkspaceNotStartedError } from "../workspace-not-started-error";
import { mainServicesOf, standInMain } from "../../test/helpers/stand-in-main";
import { NO_MODELS } from "../../test/helpers/no-models";
import { withTempDir } from "../../test/helpers/temp-dir";
import { StoreId } from "../../schemas/store-id";
import { type HostClient } from "./host-router";
import { stampInboxSeq } from "./inbox-barrier";
import { overPort, serveOnPort } from "./link";
import { serveMain } from "./main-contract/serve-main";
import { mainStateOf } from "./main-state";
import { notServedYet, notServedYetGroup } from "./not-served-yet";
import {
  type HostServices,
  type HostStart,
  type MainServices,
  type StartValues,
} from "./protocol";
import { rethrowWireErrors, throwWireErrors } from "./wire-error";
import { noop } from "radashi";

/**
 * What the boot reaches that other work serves, stood in for here: the
 * process's own setup, which this test only notes; its logs, its process
 * trees and its shells, which it leaves alone; the records copier, which
 * installs main's copier client as it is rather than relaying to it; and
 * the services the host builds of main's (`servicesFromMain`). What the
 * whole process does alike, the key files and the routes cross the link to
 * the test's main as the host's do.
 */
const standIn = vi.hoisted(() => ({
  main: undefined as HostServices | undefined,
  /** Installs main's copier client in this run's host (`bootHost`). */
  installCopier: (() => undefined) as () => void,
  /** What happened, in order, of what the start waits for. */
  happened: [] as string[],
}));

vi.mock(import("./process-setup"), () => ({
  reportErrorsSoFar: () => {
    standIn.happened.push("errors so far reported");
  },
  setUpHostProcess: () => {
    standIn.happened.push("process set up");
    return Promise.resolve();
  },
}));
vi.mock(import("./host-logs"), () => ({
  forwardHostLogs: () => () => undefined,
}));
vi.mock(import("./report-trees"), () => ({
  reportTreesToMain: () => undefined,
}));
vi.mock(import("./shell-from-main"), () => ({
  acceptShellPort: () => undefined,
  setShellsFromMain: () => undefined,
}));
vi.mock(import("./copier-from-main"), () => ({
  installCopierFromMain: () => {
    standIn.happened.push("copier installed");
    standIn.installCopier();
  },
}));
vi.mock(import("../apps/app-sign-in-check"), () => ({
  forgetThenPublish: () => {
    standIn.happened.push("removed apps forgotten");
    return Promise.resolve();
  },
  startAppSignInChecks: () => {
    standIn.happened.push("app sign-ins checked");
    return () => undefined;
  },
}));
vi.mock(import("./main-contract"), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    // The services of the main this test made, as `standIn` holds it.
    servicesFromMain: ({ modelCaches }) => {
      if (!standIn.main) {
        throw new Error("The test made no main");
      }
      const { telemetry: _telemetry, ...services } = standIn.main;
      return { ...services, models: { ...services.models, ...modelCaches } };
    },
  };
});

const dir = withTempDir("host-boot");

// Each test boots a fresh copy of the host's modules (`bootHost`); the first
// transform of that graph takes seconds on a loaded machine, so it is paid
// here rather than inside the first test's time limit.
beforeAll(async () => {
  await import("./boot");
}, 60_000);

const closing: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) {
    await close();
  }
  standIn.happened.length = 0;
});

/** Lets the host do all it can before the test looks: answers in flight over a port, and what they start. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/** The workspace's folders, its machine folder, and main's copier over them, in memory. */
function makeMain() {
  const rootDir = path.join(dir.path, "workspace");
  const machineDir = path.join(dir.path, "machine");
  fs.mkdirSync(rootDir, { recursive: true });
  fs.mkdirSync(machineDir, { recursive: true });
  const deviceId = newDeviceId();
  const folderDataDir = workspaceLayout(rootDir).dataDir;
  /** What main captured of what the host reported. */
  const captured: { context?: CaptureContext; error: unknown }[] = [];
  /** What main was told of that the person has no sign of. */
  const unseen: unknown[] = [];

  const copiers: Copier[] = [];
  const copier = new CopierClient({
    connect: (): CopierConnection => {
      const pair = channelPair();
      copiers.push(
        runCopier(
          { device: deviceId, folderDataDir, machineDir },
          pair.copier,
          {
            sendDelayMs: 0,
            steadyMs: 0,
            watch: false,
          },
        ),
      );
      return {
        ...pair.main,
        kill: () => {
          pair.main.close();
        },
        onExit: () => undefined,
      };
    },
    device: deviceId,
    folderDataDir,
    machineDir,
    restartDelaysMs: [0],
  });
  copier.start();
  closing.push(() => {
    copier.stop();
    for (const each of copiers) {
      each.close();
    }
  });

  const values = {
    appVersion: "0.0.0-test",
    deviceId,
    nodeExecEnv: {},
    pnpmBinPath: path.join(dir.path, "bin", "pnpm"),
    registryDir: path.join(dir.path, "registry"),
    rootDir,
    runtimeDir: path.join(dir.path, "runtime"),
    systemSkillsDir: path.join(dir.path, "system-skills"),
    userDataDir: machineDir,
    uvBinPath: path.join(dir.path, "bin", "uv"),
    workFoldersDir: path.join(machineDir, "work"),
    workspaceMachineDir: machineDir,
  } satisfies StartValues;
  const main = standInMain({
    models: {
      ...NO_MODELS,
      keyFiles: {
        canSave: () => Promise.resolve(true),
        read: () => Promise.resolve({ kind: "none" }),
        write: () => Promise.resolve({ saved: true }),
      },
      storedModelRoutes: {
        read: () => Promise.resolve({}),
        remember: noop,
      },
    },
    telemetry: {
      captureException: (error, context) => {
        captured.push({ context, error });
      },
      reportUnseenError: (error) => {
        unseen.push(error);
      },
    },
  });
  standIn.main = main;

  // Only the start values are reached; every other service answers as
  // not served.
  const services: Partial<MainServices> = {
    copier: notServedYetGroup("services.copier"),
    hostSetup: {
      installedApps: notServedYet("services.hostSetup.installedApps"),
      proxyRoute: notServedYet("services.hostSetup.proxyRoute"),
      startValues: () => {
        standIn.happened.push("start values answered");
        return Promise.resolve({
          loginShellAnswered: true,
          programSearchPath: process.env.PATH ?? "",
          setupAsks: false,
          values,
        });
      },
    },
    logs: notServedYetGroup("services.logs"),
    processes: notServedYetGroup("services.processes"),
    shell: notServedYetGroup("services.shell"),
  };
  return { ...main, captured, copier, machineDir, rootDir, services, unseen };
}

type Main = ReturnType<typeof makeMain>;

/**
 * One run of the host, as a process of its own would be: the boot's modules
 * loaded anew, its start set, and main's ports to it granted on new
 * channels, main's answers stamped with `postedSeq()` where given, as main
 * stamps them with the last inbox batch it posted the run
 * (`stampInboxSeq`). Answers main's client of the host port and the boot's
 * start.
 */
async function bootHost(
  main: Main,
  run: number,
  { postedSeq }: { postedSeq?: () => number } = {},
) {
  vi.resetModules();
  const { acceptGrant, startInHost } = await import("./boot");
  const { setHostStart } = await import("./host-start");
  const { installRecordsCopier, refuseRecordsCopiesHere } =
    await import("../local-records/held-copies");
  const { hostContext } = await import("./host-context");
  refuseRecordsCopiesHere();
  standIn.installCopier = () => {
    installRecordsCopier(main.copier);
  };
  setHostStart({
    build: "0.0.0-test",
    canAnswerTabAsks: true,
    execPath: process.execPath,
    hasCamera: true,
    hasPersonHistory: true,
    hasWindow: true,
    launchedAt: 0,
    parentPid: process.pid,
    run,
    seams: false,
    workspaceMachineDir: main.machineDir,
  } satisfies HostStart);

  const toMain = new MessageChannel();
  serveOnPort(
    serveMain(mainServicesOf(main, main.services)),
    toMain.port2,
    {},
    {
      interceptors: [
        throwWireErrors,
        ...(postedSeq ? [stampInboxSeq(postedSeq)] : []),
      ],
    },
  );
  acceptGrant({ name: "main", t: "port" }, toMain.port1);
  const toHost = new MessageChannel();
  acceptGrant({ name: "host", t: "port" }, toHost.port1);
  const { client: host } = overPort<HostClient>(toHost.port2, {
    interceptors: [rethrowWireErrors],
  });

  closing.push(async () => {
    // The run ends as its process would, its records on disk first.
    let isStarted = false;
    try {
      await host.internal.control.quit.disposeRecords();
      hostContext().services.workspace.stop();
      isStarted = true;
    } catch {
      // It never started.
    }
    if (isStarted) {
      // The start's last writes, made once the settings store has opened: one
      // landing later meets the test's folder being removed.
      const file = path.join(
        main.machineDir,
        WORKSPACE_MACHINE_ENTRIES.agentState,
      );
      await vi.waitFor(
        () => {
          expect(JSON.parse(fs.readFileSync(file, "utf8"))).toMatchObject({
            chatModel: {},
            imageModel: {},
            suggestNextMessage: expect.any(Boolean),
            videoModel: {},
          });
        },
        { timeout: 5000 },
      );
    }
    for (const { port1, port2 } of [toMain, toHost]) {
      port1.close();
      port2.close();
    }
  });
  /** Main's state, sent whole, as main sends it first on each run. */
  const sendMainState = () => {
    standIn.happened.push("main state sent");
    return host.internal.inbox.post({
      messages: [{ state: mainStateOf(main), type: "mainState" }],
      seq: 1,
    });
  };
  return { host, sendMainState, start: startInHost };
}

describe("the host's boot", () => {
  it("sets the process up and answers the boot migrations before the start, and a call needing the workspace as not started", async () => {
    const main = makeMain();
    const { host } = await bootHost(main, 1);

    expect(standIn.happened).toEqual([
      "errors so far reported",
      "process set up",
    ]);
    // An error met before the start reaches main as any later one does.
    const { report } = await import("../reporter");
    report(new Error("lost while starting"));
    await expect.poll(() => main.captured).toHaveLength(1);
    expect(main.captured[0]?.error).toMatchObject({
      message: "lost while starting",
    });

    await expect(
      host.internal.control.bootMigrations.projectFoldersAdopted({
        machineDir: main.machineDir,
      }),
    ).resolves.toBe(false);
    await expect(host.workspace.decision.available()).rejects.toBeInstanceOf(
      WorkspaceNotStartedError,
    );
  });

  it("starts once main's state arrives whole, then serves the workspace on the host port and reports to main", async () => {
    const main = makeMain();
    const { host, sendMainState, start } = await bootHost(main, 1);

    const started = start();
    await expect
      .poll(() => standIn.happened)
      .toEqual([
        "errors so far reported",
        "process set up",
        "start values answered",
      ]);
    await settle();
    await sendMainState();
    await started;

    expect(standIn.happened).toEqual([
      "errors so far reported",
      "process set up",
      "start values answered",
      "main state sent",
      "copier installed",
      "removed apps forgotten",
      "app sign-ins checked",
    ]);
    await expect(host.workspace.decision.available()).resolves.toBe(false);
    const { id } = await host.workspace.chats.ensure({
      firstWords: "Plan the garden beds",
      sessionId: StoreId.newSessionId(),
    });
    await expect(host.workspace.chats.byId({ id })).resolves.toMatchObject({
      id,
    });
    expect(
      fs.readdirSync(
        path.join(localRecordsLayout(main.machineDir).chatsDir, id),
      ),
    ).not.toEqual([]);

    // A report in the host reaches main's `captureException` over the
    // link, with the host's last calls as its breadcrumbs.
    const { report, reportUnseenError } = await import("../reporter");
    report(new Error("lost the turn"), { area: "chat", chatId: id });
    await expect.poll(() => main.captured).toHaveLength(1);
    expect(main.captured[0]?.error).toMatchObject({ message: "lost the turn" });
    expect(main.captured[0]?.context).toMatchObject({
      area: "chat",
      breadcrumbs: expect.arrayContaining([
        expect.objectContaining({ message: "workspace.chats.byId ok" }),
      ]),
      chatId: id,
    });
    // An error the person has no sign of reaches main's `reportUnseenError`.
    reportUnseenError(new Error("left out some of the chat"), {});
    await expect.poll(() => main.unseen).toHaveLength(1);
    expect(main.unseen[0]).toMatchObject({
      message: "left out some of the chat",
    });
  });

  it("closes a folder at its new name before the workspace runs, for a move no run before answered", async () => {
    const main = makeMain();
    const moved = path.join(dir.path, "Old taxes");
    fs.mkdirSync(moved);
    const permissions = path.join(
      main.machineDir,
      WORKSPACE_MACHINE_ENTRIES.permissions,
    );
    fs.writeFileSync(
      permissions,
      JSON.stringify({
        folders: [
          {
            addedAt: new Date(0),
            level: "never",
            path: path.join(dir.path, "Taxes"),
          },
        ],
      }),
    );
    noteMovesAhead(main.machineDir, [
      { from: path.join(dir.path, "Taxes"), to: moved },
    ]);
    const { sendMainState, start } = await bootHost(main, 2);

    await Promise.all([start(), sendMainState()]);

    expect(JSON.parse(fs.readFileSync(permissions, "utf8"))).toMatchObject({
      folders: [{ level: "never", path: moved }],
    });
  });

  it("looks after the apps' sign-ins once their key files have been read", async () => {
    const main = makeMain();
    let openKeyring = () => {};
    const keyring = new Promise<void>((resolve) => {
      openKeyring = resolve;
    });
    main.models.keyFiles = {
      canSave: () => Promise.resolve(true),
      read: async (name) => {
        await keyring;
        standIn.happened.push(`read ${name}`);
        return { kind: "none" };
      },
      write: () => Promise.resolve({ saved: true }),
    };
    const { sendMainState, start } = await bootHost(main, 1);

    await sendMainState();
    const started = start();
    await settle();
    openKeyring();
    await started;

    const { happened } = standIn;
    expect(
      happened.slice(0, happened.indexOf("removed apps forgotten")),
    ).toEqual(
      expect.arrayContaining(["read app-credentials", "read app-oauth"]),
    );
    expect(happened.at(-1)).toBe("app sign-ins checked");
  });

  it("starts where main's answers wait for batches main told before the start", async () => {
    const main = makeMain();
    let posted = 0;
    const { host, start } = await bootHost(main, 1, {
      postedSeq: () => posted,
    });

    // Main's first batch, then one of messages that wait for no start, as
    // main tells a run it has linked before asking it to start.
    void host.internal.inbox.post({
      messages: [{ state: mainStateOf(main), type: "mainState" }],
      seq: 1,
    });
    void host.internal.inbox.post({
      messages: [
        { front: true, type: "setWorkspaceInFront" },
        { path: process.env.PATH ?? "", type: "programSearchPath" },
      ],
      seq: 2,
    });
    posted = 2;

    // The start values main answers are stamped with batch 2.
    await start();

    await expect(host.workspace.decision.available()).resolves.toBe(false);
  });

  it("fails the start where main's state has not arrived in time", async () => {
    const main = makeMain();
    const { start } = await bootHost(main, 1);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    closing.push(() => {
      vi.useRealTimers();
    });

    let failure: unknown;
    start().catch((error: unknown) => {
      failure = error;
    });
    while (!standIn.happened.includes("start values answered")) {
      await settle();
    }
    vi.advanceTimersByTime(ms("30 seconds") - 1);
    await settle();
    expect(failure).toBe(undefined);
    vi.advanceTimersByTime(1);
    await settle();

    expect(failure).toEqual(new Error("Main's state did not arrive in 30s"));
  });

  it("starts again as run 2 on new ports, over what run 1 wrote", async () => {
    const main = makeMain();
    const first = await bootHost(main, 1);
    const firstStart = first.start();
    await first.sendMainState();
    await firstStart;
    const { id } = await first.host.workspace.chats.ensure({
      firstWords: "Plan the garden beds",
      sessionId: StoreId.newSessionId(),
    });
    await closing.pop()?.();

    const second = await bootHost(main, 2);
    const secondStart = second.start();
    await second.sendMainState();
    await secondStart;

    await expect(
      second.host.workspace.chats.byId({ id }),
    ).resolves.toMatchObject({ id });
  });
});

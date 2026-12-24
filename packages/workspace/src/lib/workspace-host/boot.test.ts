import { noopModelCache } from "@instrument-org/ai-gateway/model-cache";
import ms from "ms";
import fs from "node:fs";
import path from "node:path";
import { MessageChannel } from "node:worker_threads";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { createMemoryAppsConfig } from "../apps/memory-config";
import { type Copier, runCopier } from "../local-records/copier";
import {
  type CopierConnection,
  CopierClient,
} from "../local-records/copier-client";
import { channelPair } from "../local-records/copier-protocol";
import { localRecordsLayout } from "../local-records/local-layout";
import { newDeviceId } from "../records/device-id";
import { workspaceLayout } from "../workspace-layout";
import { WorkspaceNotStartedError } from "../workspace-not-started-error";
import { withTempDir } from "../../test/helpers/temp-dir";
import { createStubBrowserConfig } from "../../test/helpers/stub-browser-config";
import { StoreId } from "../../schemas/store-id";
import { unavailableWebSearchClient } from "../../schemas/web-search";
import { type WorkspaceConfig } from "../../types";
import { type HostClient } from "./host-router";
import { stampInboxSeq } from "./inbox-barrier";
import { overPort, serveOnPort } from "./link";
import { type ConfigFromMain, serveConfigAsMain } from "./main-contract";
import { mainStateOf } from "./main-state";
import { notServedYet, notServedYetGroup } from "./not-served-yet";
import {
  type HostStart,
  type MainServices,
  type StartValues,
} from "./protocol";
import { rethrowWireErrors, throwWireErrors } from "./wire-error";

/**
 * What the boot reaches that other work serves, stood in for here: the
 * process's own setup, which this test only notes; its logs, its process
 * trees and its shells, which it leaves alone; the records copier, which installs main's copier client as
 * it is rather than relaying to it; and the config rows, the workspace's
 * config answered whole for `configFromMain`.
 */
const standIn = vi.hoisted(() => ({
  config: undefined as unknown,
  /** Installs main's copier client in this run's host (`bootHost`). */
  installCopier: (() => undefined) as () => void,
  /** What happened, in order, of what the start waits for. */
  happened: [] as string[],
}));

vi.mock(import("./process-setup"), () => ({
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
vi.mock(import("../chat/next-message"), async (importOriginal) => ({
  ...(await importOriginal()),
  nextMessageSettingChanged: () => {
    standIn.happened.push("suggestions read again");
  },
}));
vi.mock(import("./main-contract"), async (importOriginal) => ({
  ...(await importOriginal()),
  // The config this test made, as `standIn` holds it.
  configFromMain: () => ({
    ...(standIn.config as ConfigFromMain),
    webSearch: unavailableWebSearchClient,
  }),
}));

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
  const fromMain = {
    apps: createMemoryAppsConfig(),
    browser: createStubBrowserConfig(),
    captureException: () => undefined,
    getAIProviderConfigs: () => [],
    modelCache: noopModelCache,
    trashItem: () => Promise.resolve(),
  } satisfies ConfigFromMain;
  standIn.config = fromMain;
  // Main's own config holds its paths parsed; none of these rows reads them.
  const config = { ...fromMain, ...values } as unknown as WorkspaceConfig;

  // Only the start values are reached; every other service answers as
  // not served.
  const services: MainServices = {
    copier: notServedYetGroup("services.copier"),
    hostSetup: {
      installedApps: notServedYet("services.hostSetup.installedApps"),
      proxyRoute: notServedYet("services.hostSetup.proxyRoute"),
      startValues: () => {
        standIn.happened.push("start values answered");
        return Promise.resolve({
          loginShellAnswered: true,
          programSearchPath: process.env.PATH ?? "",
          values,
        });
      },
    },
    layoutMarks: notServedYetGroup("services.layoutMarks"),
    logs: notServedYetGroup("services.logs"),
    processes: notServedYetGroup("services.processes"),
    shell: notServedYetGroup("services.shell"),
  };
  return { config, copier, machineDir, rootDir, services };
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
    serveConfigAsMain(main.config, main.services),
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
    try {
      await host.internal.control.quit.disposeRecords();
      hostContext().workspaceRef.stop();
    } catch {
      // It never started.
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
      messages: [{ state: mainStateOf(main.config), type: "mainState" }],
      seq: 1,
    });
  };
  return { host, sendMainState, start: startInHost };
}

describe("the host's boot", () => {
  it("sets the process up and answers the boot migrations before the start, and a call needing the workspace as not started", async () => {
    const main = makeMain();
    const { host } = await bootHost(main, 1);

    expect(standIn.happened).toEqual(["process set up"]);

    await expect(
      host.internal.control.bootMigrations.projectFoldersAdopted({
        machineDir: main.machineDir,
      }),
    ).resolves.toBe(false);
    await expect(host.workspace.decision.available()).rejects.toBeInstanceOf(
      WorkspaceNotStartedError,
    );
  });

  it("starts once main's state arrives whole, then serves the workspace on the host port", async () => {
    const main = makeMain();
    const { host, sendMainState, start } = await bootHost(main, 1);

    const started = start();
    await expect
      .poll(() => standIn.happened)
      .toEqual(["process set up", "start values answered"]);
    await settle();
    await sendMainState();
    await started;

    expect(standIn.happened).toEqual([
      "process set up",
      "start values answered",
      "main state sent",
      "copier installed",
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
      messages: [{ state: mainStateOf(main.config), type: "mainState" }],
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

  it("has the suggestions read again only when main says suggesting turned on or off", async () => {
    const main = makeMain();
    const { host, sendMainState, start } = await bootHost(main, 1);
    const started = start();
    await sendMainState();
    await started;
    const { preferences } = mainStateOf(main.config);
    const post = (seq: number, maySuggestNextMessage: boolean) =>
      host.internal.inbox.post({
        messages: [
          {
            changed: { preferences: { ...preferences, maySuggestNextMessage } },
            type: "mainStateChanged",
          },
        ],
        seq,
      });

    await post(2, preferences.maySuggestNextMessage);
    await post(3, !preferences.maySuggestNextMessage);
    await post(4, !preferences.maySuggestNextMessage);

    expect(
      standIn.happened.filter((what) => what === "suggestions read again"),
    ).toHaveLength(1);
  });

  it("tells main what a Claude account says of Fast, for the model picker main serves", async () => {
    const main = makeMain();
    const told: [string, string | undefined][] = [];
    standIn.config = {
      ...(standIn.config as ConfigFromMain),
      noteReportedFastMode: (providerConfigId, disabledReason) => {
        told.push([providerConfigId, disabledReason]);
      },
    } satisfies ConfigFromMain;
    const { sendMainState, start } = await bootHost(main, 1);
    const started = start();
    await sendMainState();
    await started;
    // The gateway this run loaded, which a Claude account's turn tells.
    const { noteReportedFastMode } = await import("@instrument-org/ai-gateway");

    noteReportedFastMode("claude-1", "extra_usage_disabled");
    noteReportedFastMode("claude-1", undefined);

    expect(told).toEqual([
      ["claude-1", "extra_usage_disabled"],
      ["claude-1", undefined],
    ]);
  });

  it("reports through main a Claude Code that leaves out a chat's history", async () => {
    const main = makeMain();
    const told: unknown[][] = [];
    standIn.config = {
      ...(standIn.config as ConfigFromMain),
      reportUnseenError: (error, surface, context) => {
        told.push([(error as Error).message, surface, context]);
      },
    } satisfies ConfigFromMain;
    const { sendMainState, start } = await bootHost(main, 1);
    const started = start();
    await sendMainState();
    await started;
    // The gateway this run loaded, which a Claude account's turn tells.
    const { reportReplayProblem } = await import("@instrument-org/ai-gateway");

    reportReplayProblem("History left out", { given: 9, read: 7 });

    expect(told).toEqual([
      [
        "History left out",
        "claude-history",
        { area: "ai-gateway", data: { given: 9, read: 7 } },
      ],
    ]);
  });

  it("tells main each new context window a Claude account reports, for the model picker main serves", async () => {
    const main = makeMain();
    const told: [string, string, number][] = [];
    standIn.config = {
      ...(standIn.config as ConfigFromMain),
      noteReportedContextLength: ({ params, providerId }, tokens) => {
        told.push([params.providerConfigId, providerId, tokens]);
      },
    } satisfies ConfigFromMain;
    const { sendMainState, start } = await bootHost(main, 1);
    const started = start();
    await sendMainState();
    await started;
    // The gateway this run loaded, which a Claude account's turn tells.
    const { noteReportedContextLength } =
      await import("@instrument-org/ai-gateway/context-windows");
    const model = {
      params: { providerConfigId: "claude-1" },
      providerId: "claude-opus-5-5",
    };

    noteReportedContextLength(model, 200_000);
    noteReportedContextLength(model, 200_000);
    noteReportedContextLength(model, 1_000_000);

    expect(told).toEqual([
      ["claude-1", "claude-opus-5-5", 200_000],
      ["claude-1", "claude-opus-5-5", 1_000_000],
    ]);
  });
});

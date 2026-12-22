// Mode H of the same-behavior check: the real actor in this process, built
// as the evals build it (`buildEvalWorkspace`), with a scripted model on
// loopback and main's records copier, driven through the host client main
// reaches the workspace with.
//
// With EVAL_HOST_LINK=port, every link the workspace's host has crosses a
// node MessageChannel, still in this process: the harness's config is served
// as main serves its own and read back as the host reads it
// (`configThroughMain`), the records copier is reached through main's client
// of it, and the workspace router is called over a port.

import {
  type AIGatewayProviderConfig,
  fetchModelResultsForProviders,
  noopModelCache,
} from "@instrument-org/ai-gateway";
import { AIProviderConfigIdSchema } from "@instrument-org/shared";
import { execa } from "execa";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { MessageChannel } from "node:worker_threads";
import { pick } from "radashi";

import { startModelStub } from "../../../../.agents/skills/studio-chrome-devtools/scripts/drive/model-stub.mjs";
import {
  appCatalogChanges,
  appListChanges,
  chatSettles,
  taskAskOpens,
  turnEnds,
  turnEndsElsewhere,
} from "../../src/lib/host-events";
import { CopierClient } from "../../src/lib/local-records/copier-client";
import { copierInThisProcess } from "../../src/lib/local-records/copier-process";
import { installRecordsCopier } from "../../src/lib/local-records/held-copies";
import { localRecordsLayout } from "../../src/lib/local-records/local-layout";
import { loadChatIndex } from "../../src/lib/record-folders";
import { installCopierFromMain } from "../../src/lib/workspace-host/copier-from-main";
import {
  type HostClient,
  hostClientInProcess,
  hostRouter,
} from "../../src/lib/workspace-host/host-router";
import {
  LinkClosedError,
  overPort,
  serveOnPort,
} from "../../src/lib/workspace-host/link";
import { copierServiceOf } from "../../src/lib/workspace-host/main-contract/copier";
import { type StartValues } from "../../src/lib/workspace-host/main-contract/host-setup";
import { notServedYetGroup } from "../../src/lib/workspace-host/not-served-yet";
import {
  rethrowWireErrors,
  throwWireErrors,
} from "../../src/lib/workspace-host/wire-error";
import { workspaceLayout } from "../../src/lib/workspace-layout";
import { type WorkspaceInput } from "../../src/machines/workspace";
import { configThroughMain } from "../../src/test/helpers/config-through-main";
import { buildEvalWorkspace, type EvalWorkspace } from "../harness";
import { systemTmpdir } from "../lib/eval-tmpdir";
import { EVAL_MACHINE_DIR_NAME } from "../lib/run-record";
import { sharedRuntimeDir } from "../lib/workspace-cleanup";
import { resolveRegistryDir } from "../utils";
import {
  type CheckClient,
  listMessages,
  processesOf,
  routerCheckClient,
  runScenario,
  settledProcesses,
} from "./driver";
import { Masker } from "./normalize";
import { scenarios, type ScenarioPlaces } from "./scenarios";
import {
  bothSpellings,
  type RunPlaces,
  type RunReport,
  snapshotOf,
  storesOf,
  writeJSON,
  writeSnapshot,
} from "./snapshot";

export const REPO_ROOT = path.resolve(import.meta.dirname, "../../../..");

/** Loopback pages the scenarios open: a page with a button, and one of about 3 MB. */
export async function servePages() {
  const paragraph =
    "<p>Every line of this page is the same sentence, said again to make it long.</p>\n";
  const large = `<!doctype html><title>Large page</title><h1>Large page</h1>\n${paragraph.repeat(
    Math.ceil((3 * 1024 * 1024) / paragraph.length),
  )}`;
  const button = `<!doctype html><title>Button page</title><h1>Button page</h1>
<button onclick="document.querySelector('output').textContent='Pressed'">Press me</button>
<output>Not pressed</output>`;
  const server = http.createServer((request, response) => {
    const body =
      request.url === "/large"
        ? large
        : request.url === "/button"
          ? button
          : undefined;
    response.writeHead(body === undefined ? 404 : 200, {
      "content-type": "text/html; charset=utf-8",
    });
    response.end(body ?? "Not here");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    buttonPage: `http://127.0.0.1:${port}/button`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
    largePage: `http://127.0.0.1:${port}/large`,
  };
}

/**
 * Listens to every stream main hears from the workspace, as main subscribes
 * to them, until `signal` aborts. Answers a take of what arrived since the
 * last take, by stream.
 */
function hearHostEvents(signal: AbortSignal) {
  let heard: Record<string, unknown[]> = {};
  const streams: Record<string, AsyncIterable<unknown>> = {
    appCatalogChanges: appCatalogChanges(signal),
    appListChanges: appListChanges(signal),
    chatSettles: chatSettles({ signal }),
    taskAskOpens: taskAskOpens({ signal }),
    turnEnds: turnEnds(signal),
    turnEndsElsewhere: turnEndsElsewhere(signal),
  };
  for (const [name, stream] of Object.entries(streams)) {
    void (async () => {
      try {
        for await (const event of stream) {
          (heard[name] ??= []).push(event);
        }
      } catch {
        // Ended by the abort.
      }
    })();
  }
  return () => {
    const taken = heard;
    heard = {};
    return taken;
  };
}

/** Whether every link the workspace's host has crosses a port (EVAL_HOST_LINK=port). */
const OVER_PORTS = process.env.EVAL_HOST_LINK === "port";

/** How long a run's records copier is given to send what is left once its workspace stops. */
const COPIER_FLUSH_MS = 5000;

/** The input's values main hands the host as it starts it (`StartValues`). */
const START_VALUE_NAMES = Object.keys({
  appVersion: true,
  deviceId: true,
  knownFolders: true,
  legacyTasks: true,
  macAppsServer: true,
  macHelperBinPath: true,
  mxcExecPath: true,
  nativeSandbox: true,
  nodeExecEnv: true,
  outputDir: true,
  pnpmBinPath: true,
  reasoningEffort: true,
  registryDir: true,
  rootDir: true,
  runtimeDir: true,
  seatbeltHelperPath: true,
  systemSkillsDir: true,
  tempFolders: true,
  userDataDir: true,
  uutilsDir: true,
  uutilsOutsideSandbox: true,
  uvBinPath: true,
  workFoldersDir: true,
  workspaceDbFile: true,
  workspaceMachineDir: true,
} satisfies Record<keyof StartValues, true>) as (keyof StartValues)[];

/**
 * The input the harness built, with main's records copier started over its
 * workspace, as the app starts one, and the chat index read from the local
 * copy the actor then keeps its chats in. In this process the workspace's
 * copier is main's client itself. Over ports it is the host's, reaching
 * main's client through main: the input is served as main serves its
 * config, with the copier among main's services, and handed back as the
 * host would have it. Either is installed before the actor opens anything.
 * What a stop closes goes in `closing`, and each batch of notices that
 * fails to post while its link is open goes in `noticeFailures`.
 */
function inputWithCopier(
  closing: (() => Promise<void> | void)[],
  noticeFailures: unknown[],
) {
  return async (input: WorkspaceInput): Promise<WorkspaceInput> => {
    const device = input.deviceId;
    const folderDataDir = workspaceLayout(input.rootDir).dataDir;
    const machineDir = input.workspaceMachineDir;
    const copier = new CopierClient({
      connect: () => copierInThisProcess({ device, folderDataDir, machineDir }),
      device,
      folderDataDir,
      machineDir,
    });
    copier.start();
    const stopCopier = () => copier.flushThenStop(COPIER_FLUSH_MS);
    if (!OVER_PORTS) {
      const uninstall = installRecordsCopier(copier);
      closing.push(async () => {
        await stopCopier();
        uninstall();
      });
      await loadChatIndex(localRecordsLayout(machineDir).chatsDir);
      return input;
    }
    const fromMain = configThroughMain(input, {
      failed: (error) => {
        // A notice said as a stop closes the link has nowhere to go.
        if (error instanceof LinkClosedError) {
          return;
        }
        console.error("Notices to main failed", error);
        noticeFailures.push(error);
      },
      // The harness starts no process of the host's own, so the copier is
      // the one service the workspace reaches.
      services: {
        copier: copierServiceOf(() => copier),
        hostSetup: notServedYetGroup("services.hostSetup"),
        layoutMarks: notServedYetGroup("services.layoutMarks"),
        logs: notServedYetGroup("services.logs"),
        processes: notServedYetGroup("services.processes"),
        schedules: notServedYetGroup("services.schedules"),
        shell: notServedYetGroup("services.shell"),
      },
    });
    installCopierFromMain(fromMain.main, {
      deviceId: device,
      rootDir: input.rootDir,
      workspaceMachineDir: machineDir,
    });
    closing.push(async () => {
      await stopCopier();
      fromMain.close();
    });
    await loadChatIndex(localRecordsLayout(machineDir).chatsDir);
    return {
      ...fromMain.config,
      ...pick(input, START_VALUE_NAMES),
      aiGatewayApp: input.aiGatewayApp,
    };
  };
}

/**
 * A client of the workspace router over `context`: in this process, or,
 * over ports, served on one end of a node MessageChannel and called from
 * the other, the channel closed with the run's other links.
 */
function routerClientOf(
  context: Parameters<typeof hostClientInProcess>[0],
  closing: (() => Promise<void> | void)[],
): CheckClient {
  if (!OVER_PORTS) {
    return routerCheckClient(hostClientInProcess(context).workspace);
  }
  const channel = new MessageChannel();
  serveOnPort(hostRouter, channel.port2, context, {
    interceptors: [throwWireErrors],
  });
  const { client } = overPort<HostClient>(channel.port1, {
    interceptors: [rethrowWireErrors],
  });
  closing.push(() => {
    channel.port1.close();
    channel.port2.close();
  });
  return routerCheckClient(client.workspace);
}

export const commitHere = async () =>
  (
    await execa("git", ["rev-parse", "HEAD"], { cwd: REPO_ROOT, reject: false })
  ).stdout.trim();

export async function runHeadless({
  keep,
  only,
  out,
}: {
  keep: boolean;
  only?: readonly number[];
  out: string;
}): Promise<RunReport> {
  const workspaceRootDir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "instrument-same-behavior-")),
  );
  const machineDir = path.join(workspaceRootDir, EVAL_MACHINE_DIR_NAME);
  const outsideFolder = fs.realpathSync(
    fs.mkdtempSync(
      path.join(systemTmpdir(), "instrument-same-behavior-outside-"),
    ),
  );
  fs.writeFileSync(
    path.join(outsideFolder, "inside.txt"),
    "A file outside the chat's folders.\n",
  );
  const pages = await servePages();
  const scenarioPlaces: ScenarioPlaces = { ...pages, outsideFolder };
  const chosen = scenarios(scenarioPlaces).filter(
    (scenario) =>
      scenario.modes.includes("headless") &&
      (only === undefined || only.includes(scenario.id)),
  );
  const stub = await startModelStub([], {
    scripts: Object.fromEntries(
      chosen.flatMap((scenario) => Object.entries(scenario.scripts)),
    ),
  });
  const providerConfig: AIGatewayProviderConfig.Type = {
    apiKey: "stand-in",
    baseURL: stub.baseURL,
    cacheIdentifier: "same-behavior",
    displayName: "Scripted",
    id: AIProviderConfigIdSchema.parse("scripted"),
    type: "openai-compatible",
  };
  const [listed] = await fetchModelResultsForProviders([providerConfig], {
    captureException: () => undefined,
    modelCache: noopModelCache,
  });
  const modelURI = listed?.isOk() ? listed.value[0]?.uri : undefined;
  if (!modelURI) throw new Error("The scripted model was not listed.");

  // What stops the copier of the workspace started last, and closes its links over ports.
  const closing: (() => Promise<void> | void)[] = [];
  // Notices that did not reach main over a port, which fail the run.
  const noticeFailures: unknown[] = [];
  const closeLinks = async () => {
    for (const close of closing.splice(0)) {
      await close();
    }
  };
  if (OVER_PORTS) {
    process.stderr.write("Every link of the workspace's host over ports\n");
  }
  const start = () =>
    buildEvalWorkspace([], {
      personFolder: workspaceRootDir,
      providerConfigs: [providerConfig],
      registryDir: resolveRegistryDir(),
      runtimeDir: sharedRuntimeDir(),
      throughMain: inputWithCopier(closing, noticeFailures),
      workspaceRootDir,
    });
  const clientOf = (workspace: EvalWorkspace): CheckClient =>
    routerClientOf(
      {
        workspaceConfig: workspace.actor.getSnapshot().context.config,
        workspaceRef: workspace.actor,
      },
      closing,
    );

  let workspace = await start();
  const deviceId = workspace.actor.getSnapshot().context.config.deviceId;
  const places: RunPlaces = {
    chatsDirs: [
      workspaceLayout(workspaceRootDir).chatsDir,
      localRecordsLayout(machineDir).chatsDir,
    ],
    deviceId,
    devicesDirs: [
      workspaceLayout(workspaceRootDir).devicesDir,
      localRecordsLayout(machineDir).devicesDir,
    ],
    masks: {
      deviceId,
      places: [
        ...bothSpellings(path.join(machineDir, "work"), "<work>"),
        ...bothSpellings(workspaceRootDir, "<root>"),
        ...bothSpellings(outsideFolder, "<outside>"),
        ...bothSpellings(os.homedir(), "<home>"),
        ...bothSpellings(sharedRuntimeDir(), "<runtime>"),
        ...bothSpellings(REPO_ROOT, "<repo>"),
        ...bothSpellings(os.tmpdir(), "<tmp>"),
        ...bothSpellings(systemTmpdir(), "<tmp>"),
        // The agent is told these folders' names on their own, as a project's.
        { path: path.basename(workspaceRootDir), token: "<root-name>" },
        { path: path.basename(os.homedir()), token: "<home-name>" },
      ],
    },
    workFoldersDir: path.join(machineDir, "work"),
  };
  const report: RunReport = {
    commit: await commitHere(),
    mode: "headless",
    readBack: [],
    scenarios: [],
    stores: [],
  };
  const read: { chatId: string; messages: unknown[]; sessionId: string }[] = [];
  const hearing = new AbortController();
  const takeHeard = hearHostEvents(hearing.signal);
  try {
    let client = clientOf(workspace);
    for (const scenario of chosen) {
      process.stderr.write(`${scenario.id} ${scenario.name}\n`);
      const before = new Set(
        processesOf(process.pid, [workspaceRootDir]).map((each) => each.pid),
      );
      const run = await runScenario(client, scenario, { modelURI });
      // The chat's id is a slug of its first words with a suffix made up anew.
      places.masks.places.push({
        path: run.chatId,
        token: `<chat:${scenario.name}>`,
      });
      const leftOver = await settledProcesses(before, process.pid, [
        workspaceRootDir,
      ]);
      const messages = await listMessages(client, run.chatId, run.sessionId);
      read.push({ chatId: run.chatId, messages, sessionId: run.sessionId });
      const { findings, snapshot } = snapshotOf(places, run.chatId, {
        events: takeHeard(),
        rpc: {
          messages,
          ...(scenario.hasTasks
            ? { tasks: await client.call("chats.tasks", { id: run.chatId }) }
            : {}),
        },
      });
      const masker = new Masker(places.masks);
      report.scenarios.push({
        findings: {
          ...findings,
          leftOver: leftOver.map((each) => masker.text(each)),
          timedOut: run.timedOut,
        },
        id: scenario.id,
        name: scenario.name,
        timings: run.timings,
      });
      writeSnapshot(out, scenario, snapshot);
    }

    const stores = storesOf(places);
    report.stores = stores.broken;
    writeJSON(path.join(out, "stores.json"), stores.logs);

    // Records read back: a fresh actor over the same folders reads every
    // chat as the one that wrote it did.
    workspace.stop();
    await workspace.closeBrowsers();
    await closeLinks();
    workspace = await start();
    client = clientOf(workspace);
    for (const before of read) {
      const after = await listMessages(client, before.chatId, before.sessionId);
      report.readBack.push({
        chat: before.chatId,
        equal:
          JSON.stringify(new Masker(places.masks).value(before.messages)) ===
          JSON.stringify(new Masker(places.masks).value(after)),
      });
    }
  } finally {
    hearing.abort();
    workspace.stop();
    await workspace.closeBrowsers();
    await closeLinks();
    await stub.close();
    await pages.close();
    if (keep) {
      process.stderr.write(`Kept the run's workspace at ${workspaceRootDir}\n`);
    } else {
      fs.rmSync(outsideFolder, { force: true, recursive: true });
      fs.rmSync(workspaceRootDir, { force: true, recursive: true });
    }
  }
  writeJSON(path.join(out, "report.json"), report);
  if (noticeFailures.length > 0) {
    throw new Error(
      `${noticeFailures.length} batch(es) of notices did not reach main over the port`,
    );
  }
  return report;
}

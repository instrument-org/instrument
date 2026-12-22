import {
  type AIGatewayProviderConfig,
  fetchModelResultsForProviders,
} from "@instrument-org/ai-gateway";
import { noopModelCache } from "@instrument-org/ai-gateway/model-cache";
import { AIProviderConfigIdSchema } from "@instrument-org/shared";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { startModelStub } from "../../../../../.agents/skills/studio-chrome-devtools/scripts/drive/model-stub.mjs";
import { createMemoryAppsConfig } from "../apps/memory-config";
import { CopierClient } from "../local-records/copier-client";
import { copierInThisProcess } from "../local-records/copier-process";
import { newDeviceId } from "../records/device-id";
import { workspaceLayout } from "../workspace-layout";
import { withTempDir } from "../../test/helpers/temp-dir";
import { createStubBrowserConfig } from "../../test/helpers/stub-browser-config";
import { startHostWorker } from "../../test/helpers/host-worker-from-source";
import { StoreId } from "../../schemas/store-id";
import { unavailableWebSearchClient } from "../../schemas/web-search";
import { type ConfigFromMain } from "./main-contract";
import { copierServiceOf } from "./main-contract/copier";
import { notServedYet, notServedYetGroup } from "./not-served-yet";
import { type HostStart, type StartValues } from "./protocol";

const dir = withTempDir("host-worker");

const closing: (() => Promise<unknown> | void)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) {
    await close();
  }
});

describe("the host in a worker thread", () => {
  it("runs a turn with no Electron, on ports a plain Node process grants it", async () => {
    expect(process.versions.electron).toBe(undefined);

    const stub = await startModelStub(["The beds are planned."]);
    closing.push(() => stub.close());
    const provider: AIGatewayProviderConfig.Type = {
      apiKey: "stand-in",
      baseURL: stub.baseURL,
      cacheIdentifier: "host-worker",
      displayName: "Scripted",
      id: AIProviderConfigIdSchema.parse("scripted"),
      type: "openai-compatible",
    };
    const [listed] = await fetchModelResultsForProviders([provider], {
      captureException: () => undefined,
      modelCache: noopModelCache,
    });
    const modelURI = listed?.isOk() ? listed.value[0]?.uri : undefined;
    if (!modelURI) {
      throw new Error("The scripted model was not listed.");
    }

    const rootDir = path.join(dir.path, "workspace");
    const machineDir = path.join(dir.path, "machine");
    fs.mkdirSync(rootDir, { recursive: true });
    fs.mkdirSync(machineDir, { recursive: true });
    const deviceId = newDeviceId();
    const folderDataDir = workspaceLayout(rootDir).dataDir;
    const copier = new CopierClient({
      connect: () =>
        copierInThisProcess({ device: deviceId, folderDataDir, machineDir }),
      device: deviceId,
      folderDataDir,
      machineDir,
    });
    copier.start();
    closing.push(() => copier.flushThenStop(5000));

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
    const errors: unknown[] = [];
    const config = {
      apps: createMemoryAppsConfig(),
      browser: createStubBrowserConfig(),
      captureException: (error: unknown) => {
        errors.push(error);
      },
      getAIProviderConfigs: () => [provider],
      // What the host reaches of main in a turn, answered as main does for
      // a person signed out, with no default, image or video model set.
      appSettings: {
        list: () => Promise.resolve([]),
        set: () => Promise.resolve(),
      },
      approximateLocation: () => Promise.resolve(undefined),
      browserHasSiteData: () => Promise.resolve(false),
      defaultModelURI: () => Promise.resolve(undefined),
      getUser: () => Promise.resolve(undefined),
      imageModelURI: () => Promise.resolve(undefined),
      lookUpSentLinkTitles: () => undefined,
      modelCache: noopModelCache,
      readBrowserSites: () => Promise.resolve([]),
      refreshExpiredCredentials: () => Promise.resolve(),
      trashItem: () => Promise.resolve(),
      videoModelURI: () => Promise.resolve(undefined),
      webSearch: unavailableWebSearchClient,
    } satisfies ConfigFromMain;
    const start = {
      build: "0.0.0-test",
      canAnswerTabAsks: false,
      execPath: process.execPath,
      hasCamera: false,
      hasPersonHistory: false,
      hasWindow: false,
      launchedAt: Date.now(),
      parentPid: process.pid,
      run: 1,
      seams: false,
      workspaceMachineDir: machineDir,
    } satisfies HostStart;

    const {
      host,
      start: startHost,
      stop,
    } = await startHostWorker({
      config,
      services: {
        copier: copierServiceOf(() => copier),
        hostSetup: {
          installedApps: () => Promise.resolve([]),
          proxyRoute: notServedYet("services.hostSetup.proxyRoute"),
          startValues: () =>
            Promise.resolve({
              loginShellAnswered: true,
              programSearchPath: process.env.PATH ?? "",
              values,
            }),
        },
        layoutMarks: notServedYetGroup("services.layoutMarks"),
        logs: { write: () => undefined },
        processes: {
          treeSettled: () => undefined,
          treeStarted: () => undefined,
        },
        // Nothing in this turn runs a command, so no shell is served.
        shell: notServedYetGroup("services.shell"),
      },
      start,
    });
    let stopped = false;
    closing.push(async () => {
      if (!stopped) {
        await stop();
      }
    });
    await startHost();

    const sessionId = StoreId.newSessionId();
    const { id } = await host.workspace.chats.ensure({
      firstWords: "Plan the garden beds",
      sessionId,
    });
    await host.workspace.message.create({
      id,
      modelURI,
      sessionId,
      prompt: "Plan the garden beds",
    });
    // Until the reply has finished, with its text or its error.
    const reply = async () =>
      (await host.workspace.message.list({ id, sessionId })).find(
        (message) =>
          message.role === "assistant" && message.metadata?.finishedAt,
      );
    await expect.poll(reply, { interval: 50, timeout: 60_000 }).toBeDefined();
    expect(JSON.stringify(await reply())).toContain("The beds are planned.");

    stopped = true;
    await expect(stop()).resolves.toBe(0);
    // The shell is started ahead of the first command, and this main starts none.
    expect(errors).toEqual([
      expect.objectContaining({
        cause: expect.objectContaining({
          message: "Main has no services.shell.start",
        }),
      }),
    ]);
  }, 120_000);
});

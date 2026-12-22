import { MessageChannel } from "node:worker_threads";
import { afterEach, describe, expect, it } from "vitest";

import { type WorkspaceConfig } from "../../../types";
import { createMemoryAppsConfig } from "../../apps/memory-config";
import { type LayoutMarks } from "../../layout-marks";
import { createSnapshot } from "../../snapshot";
import { overPort, serveOnPort } from "../link";
import { type MainState, mainStateOf } from "../main-state";
import { notServedYet, notServedYetGroup } from "../not-served-yet";
import { rethrowWireErrors, throwWireErrors } from "../wire-error";
import {
  configFromMain,
  mainClientInProcess,
  mainClientOver,
  mainLinkOver,
  type MainServices,
  serveConfigAsMain,
} from ".";

const channels: MessageChannel[] = [];
afterEach(() => {
  for (const { port1, port2 } of channels.splice(0)) {
    port1.close();
    port2.close();
  }
});

/** Main's services, noting what reached them, each other row not served. */
function makeServices() {
  const marks: LayoutMarks[] = [];
  const trees: number[] = [];
  const services: MainServices = {
    copier: notServedYetGroup("copier"),
    hostSetup: {
      installedApps: notServedYet("hostSetup.installedApps"),
      proxyRoute: notServedYet("hostSetup.proxyRoute"),
      startValues: notServedYet("hostSetup.startValues"),
    },
    layoutMarks: {
      write: (change) => {
        marks.push(change);
        return Promise.resolve();
      },
    },
    logs: { write: notServedYet("logs.write") },
    processes: {
      treeSettled: notServedYet("processes.treeSettled"),
      treeStarted: ({ pid }) => {
        if (pid < 0) {
          throw new Error("no such tree");
        }
        trees.push(pid);
      },
    },
    schedules: { isDarkWake: notServedYet("schedules.isDarkWake") },
    shell: {
      exited: notServedYet("shell.exited"),
      start: notServedYet("shell.start"),
    },
  };
  return { marks, services, trees };
}

/** Main's config, as much of it as these tests reach. */
function makeConfig() {
  const captured: unknown[] = [];
  const config = {
    apps: createMemoryAppsConfig(),
    captureException: (error: unknown, context?: unknown) => {
      captured.push({ context, error });
    },
  } satisfies Partial<WorkspaceConfig>;
  // Only these are reached: what main's state is read from, and
  // `captureException`.
  return { captured, config: config as WorkspaceConfig };
}

/** What main serves the host over a node MessageChannel, and the host's link to it. */
function linked(config: WorkspaceConfig, services: MainServices) {
  const channel = new MessageChannel();
  channels.push(channel);
  serveOnPort(
    serveConfigAsMain(config, services),
    channel.port2,
    {},
    {
      interceptors: [throwWireErrors],
    },
  );
  const { client } = overPort(channel.port1, {
    interceptors: [rethrowWireErrors],
  });
  return mainLinkOver(client, () => undefined);
}

describe("main's contract with the host", () => {
  it("throws for a row no work serves yet, naming it", () => {
    const { config } = makeConfig();
    const state = createSnapshot<MainState>("Main's state");
    state.set(mainStateOf(config));
    const served = configFromMain({
      main: linked(config, makeServices().services),
      start: {
        canAnswerTabAsks: true,
        hasCamera: true,
        hasPersonHistory: true,
        hasWindow: true,
      },
      state,
    });

    expect(served.browser.createTarget).toThrow(
      "not served yet: browser.createTarget",
    );
    expect(served.browser.isGuestAsleep).toThrow(
      "not served yet: browser.isGuestAsleep",
    );
  });

  it("reaches main's services over a port, and captures a notice main fails to apply", async () => {
    const { captured, config } = makeConfig();
    const { marks, services, trees } = makeServices();
    const main = mainClientOver(linked(config, services));

    await main.layoutMarks.write({ layoutVersion: 9 });
    main.processes.treeStarted({ pid: 7, run: 1 });
    main.processes.treeStarted({ pid: -1, run: 1 });
    main.processes.treeStarted({ pid: 8, run: 1 });

    expect(marks).toEqual([{ layoutVersion: 9 }]);
    await expect.poll(() => trees).toEqual([7, 8]);
    expect(captured).toEqual([
      {
        context: {
          area: "notice",
          data: { row: "services.processes.treeStarted" },
        },
        error: new Error("no such tree"),
      },
    ]);
  });

  it("reaches main's services in main's own process the same way, each input a copy", async () => {
    const captured: unknown[] = [];
    const { marks, services, trees } = makeServices();
    const main = mainClientInProcess(services, (error) => {
      captured.push(error);
    });

    const change = { layoutVersion: 9 };
    await main.layoutMarks.write(change);
    main.processes.treeStarted({ pid: -1, run: 1 });
    main.processes.treeStarted({ pid: 8, run: 1 });

    expect(marks).toEqual([change]);
    expect(marks[0]).not.toBe(change);
    await expect.poll(() => trees).toEqual([8]);
    expect(captured).toEqual([new Error("no such tree")]);
  });
});

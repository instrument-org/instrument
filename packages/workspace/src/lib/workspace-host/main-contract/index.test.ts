import { MessageChannel } from "node:worker_threads";
import { afterEach, describe, expect, it } from "vitest";

import { overPort, serveOnPort } from "../link";
import { notServedYet, notServedYetGroup } from "../not-served-yet";
import { rethrowWireErrors, throwWireErrors } from "../wire-error";
import {
  mainServicesOf,
  standInMain,
} from "../../../test/helpers/stand-in-main";
import { mainClientOver, mainLinkOver } from ".";
import { serveMain } from "./serve-main";
import { type MainServices } from "../protocol";

const channels: MessageChannel[] = [];
afterEach(() => {
  for (const { port1, port2 } of channels.splice(0)) {
    port1.close();
    port2.close();
  }
});

/** Main's services, noting what reached them, each other row not served. */
function makeServices() {
  const asked: string[] = [];
  const trees: number[] = [];
  const services: Partial<MainServices> = {
    copier: notServedYetGroup("copier"),
    hostSetup: {
      installedApps: notServedYet("hostSetup.installedApps"),
      proxyRoute: (origin) => {
        asked.push(origin);
        return Promise.resolve({ kind: "direct" });
      },
      startValues: notServedYet("hostSetup.startValues"),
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
    shell: {
      exited: notServedYet("shell.exited"),
      start: notServedYet("shell.start"),
    },
  };
  return { asked, services, trees };
}

/** What main serves the host over a node MessageChannel, noting what it captures, and the host's link to it. */
function linked(services: Partial<MainServices>) {
  const captured: unknown[] = [];
  const main = standInMain({
    telemetry: {
      captureException: (error, context) => {
        captured.push({ context, error });
      },
    },
  });
  const channel = new MessageChannel();
  channels.push(channel);
  serveOnPort(
    serveMain(mainServicesOf(main, services)),
    channel.port2,
    {},
    {
      interceptors: [throwWireErrors],
    },
  );
  const { client } = overPort(channel.port1, {
    interceptors: [rethrowWireErrors],
  });
  return { captured, link: mainLinkOver(client, () => undefined) };
}

describe("main's contract with the host", () => {
  it("reaches main's services over a port, and captures a notice main fails to apply", async () => {
    const { asked, services, trees } = makeServices();
    const { captured, link } = linked(services);
    const main = mainClientOver(link);

    expect(await main.hostSetup.proxyRoute("https://api.example")).toEqual({
      kind: "direct",
    });
    void main.processes.treeStarted({ pid: 7, run: 1 });
    void main.processes.treeStarted({ pid: -1, run: 1 });
    void main.processes.treeStarted({ pid: 8, run: 1 });

    expect(asked).toEqual(["https://api.example"]);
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
});

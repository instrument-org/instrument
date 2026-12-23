import { MessageChannel } from "node:worker_threads";
import { afterEach, describe, expect, it, onTestFinished } from "vitest";

import { type WorkspaceConfig } from "../../types";
import { forwardHostLogs } from "./host-logs";
import { overPort, serveOnPort } from "./link";
import { servicesOfConfig } from "../../test/helpers/services-of-config";
import { mainClientOver, mainLinkOver, serveMain } from "./main-contract";
import { notServedYetGroup } from "./not-served-yet";
import { rethrowWireErrors, throwWireErrors } from "./wire-error";
import { type HostLogLine, type MainServices } from "./protocol";

const channels: MessageChannel[] = [];
afterEach(() => {
  for (const { port1, port2 } of channels.splice(0)) {
    port1.close();
    port2.close();
  }
});

/** Main over a node MessageChannel, with a log that keeps the lines it is told. */
function mainWithALog() {
  const logged: HostLogLine[] = [];
  const captured: unknown[] = [];
  const services: Partial<MainServices> = {
    copier: notServedYetGroup("copier"),
    hostSetup: notServedYetGroup("hostSetup"),
    layoutMarks: notServedYetGroup("layoutMarks"),
    logs: {
      write: (lines) => {
        logged.push(...lines);
      },
    },
    processes: notServedYetGroup("processes"),
    shell: notServedYetGroup("shell"),
  };
  // Only `captureException` is reached, for a notice main fails to apply.
  const config = {
    captureException: (error: unknown) => {
      captured.push(error);
    },
  } as WorkspaceConfig;
  const channel = new MessageChannel();
  channels.push(channel);
  serveOnPort(
    serveMain(servicesOfConfig(config, services)),
    channel.port2,
    {},
    { interceptors: [throwWireErrors] },
  );
  const { client } = overPort(channel.port1, {
    interceptors: [rethrowWireErrors],
  });
  const main = mainClientOver(
    mainLinkOver(client, (error) => {
      throw error;
    }),
  );
  return { captured, logged, main };
}

describe("the host's console lines in main's log", () => {
  it("sends each console line to main at its level, in the order logged", async () => {
    const { captured, logged, main } = mainWithALog();
    onTestFinished(forwardHostLogs(main));

    console.warn(
      "Could not copy the workspace's records",
      new Error("disk full"),
    );
    console.log("%d chats read", 3);
    console.info({ chat: "chat-1", tries: [1, 2] });
    await Promise.resolve();
    console.error("Lost the turn");
    console.debug("held for", "12 s");

    await expect.poll(() => logged.length).toBe(5);
    expect(captured).toEqual([]);
    expect(logged.map(({ level }) => level)).toEqual([
      "warn",
      "info",
      "info",
      "error",
      "debug",
    ]);
    expect(logged[0]?.line).toMatch(
      /^Could not copy the workspace's records Error: disk full\n\s+at /,
    );
    expect(logged.slice(1).map(({ line }) => line)).toEqual([
      "3 chats read",
      "{ chat: 'chat-1', tries: [ 1, 2 ] }",
      "Lost the turn",
      "held for 12 s",
    ]);
  });

  it("puts the console back", () => {
    const { main } = mainWithALog();
    const { warn } = console;

    forwardHostLogs(main)();

    expect(console.warn).toBe(warn);
  });
});

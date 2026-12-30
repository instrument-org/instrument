import { expect, it } from "vitest";

import { newDeviceId } from "../records/device-id";
import { type LaunchUpgrades, upgradeWorkspace } from "./upgrade-workspace";

/**
 * The order of the launch's upgrades: the copier's first look, then each of
 * the host's boot migrations as it is called, and which of them a quit names
 * the update for. What each step does is tested where it is written.
 */

/** Runs the upgrades of a computer that has `adopted` its projects or not, noting each call. */
async function callsOf({ adopted }: { adopted: boolean }): Promise<string[]> {
  const calls: string[] = [];
  const answers: Record<string, unknown> = {
    adoptProjectFolders: { done: [], left: [] },
    projectFoldersAdopted: adopted,
    restoreProjectNames: { restored: [] },
    writeDataDirReadme: false,
  };
  await upgradeWorkspace({
    capture: (error) => {
      throw error;
    },
    deviceId: newDeviceId(),
    log: { info: () => undefined, warn: () => undefined },
    machineDir: "/machine",
    // `as`: a stand-in for the host's client that answers each migration it
    // is asked for from `answers`, noting the call.
    migrations: new Proxy(
      {},
      {
        get: (_, name: string) => () => {
          calls.push(name);
          return Promise.resolve(answers[name]);
        },
      },
    ) as LaunchUpgrades["migrations"],
    quitUnderWay: () => false,
    records: {
      lookedOnce: () => {
        calls.push("copier: lookedOnce");
        return Promise.resolve();
      },
    },
    rootDir: "/workspace",
    runEndedUnder: () => false,
    whileUpdating: async (step) => {
      calls.push("quit: updating");
      const done = await step();
      calls.push("quit: updated");
      return done;
    },
  });
  return calls;
}

it("adopts the projects under the quit's reason, once the copier has looked, then gives names back", async () => {
  expect(await callsOf({ adopted: false })).toMatchInlineSnapshot(`
    [
      "copier: lookedOnce",
      "writeDataDirReadme",
      "projectFoldersAdopted",
      "quit: updating",
      "adoptProjectFolders",
      "quit: updated",
      "restoreProjectNames",
    ]
  `);
});

it("names no update to a quit on a computer that has adopted them", async () => {
  expect(await callsOf({ adopted: true })).not.toContain("quit: updating");
});

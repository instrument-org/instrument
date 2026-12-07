import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { forgetApps } from "../../test/helpers/seed-app";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { appSteps } from "./app-steps";
import { appChanged } from "./changed";
import { createMemoryAppsConfig } from "./memory-config";
import { setUpFromDirectory } from "./set-up";
import { type StepProbes } from "./step-checks";
import { loadApp } from "./store";

// What this computer answers a step's check with, set by each test in
// place of the apps and commands really on it.
const here = vi.hoisted(() => ({
  installed: [] as string[],
  version: "",
}));

vi.mock("./step-probes", () => ({
  stepProbesHere: (): Promise<StepProbes> =>
    Promise.resolve({
      commandFound: () => Promise.resolve(here.version !== ""),
      fileExists: () => Promise.resolve(false),
      homeDir: "/Users/mac-user",
      installedApps: new Set(here.installed),
      platform: "mac",
      run: () =>
        Promise.resolve({
          exitCode: here.version === "" ? 127 : 0,
          output: here.version,
        }),
    }),
}));

vi.mock("./changed", () => ({ appChanged: vi.fn() }));

const apps = getWorkspaceConfig().apps;
const signal = AbortSignal.timeout(10_000);

beforeEach(() => {
  here.installed = [];
  here.version = "";
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    apps: createMemoryAppsConfig(),
  });
});

afterEach(async () => {
  setWorkspaceConfig({ ...getWorkspaceConfig(), apps });
  await forgetApps();
});

const statusOf = async (slug: string) =>
  (await getWorkspaceConfig().apps.connections.get(slug))?.status;

it("connects an app reached by a command once its last step is done, and waits again when one stops passing", async () => {
  await setUpFromDirectory({ signal, slug: "obsidian" });
  expect((await loadApp("obsidian"))._unsafeUnwrap().manifest).toMatchObject({
    command: "obsidian",
    type: "cli",
  });
  expect(await statusOf("obsidian")).toBe("needs-steps");
  expect((await appSteps("obsidian", signal))?.map((each) => each.state))
    .toMatchInlineSnapshot(`
    [
      "next",
      "later",
    ]
  `);

  here.installed = ["md.obsidian"];
  here.version = "Command line interface is not enabled.";
  expect(
    (await appSteps("obsidian", signal))?.map((each) => each.state),
  ).toEqual(["done", "next"]);
  expect(await statusOf("obsidian")).toBe("needs-steps");

  here.version = "1.15.1 (installer 1.15.1)";
  expect(
    (await appSteps("obsidian", signal))?.map((each) => each.state),
  ).toEqual(["done", "done"]);
  expect(await statusOf("obsidian")).toBe("connected");
  // Said once, to the chat whose card waits on it.
  expect(vi.mocked(appChanged).mock.calls).toContainEqual([
    "obsidian",
    { event: "connected" },
  ]);
  await appSteps("obsidian", signal);
  expect(
    vi
      .mocked(appChanged)
      .mock.calls.filter(([, happened]) => happened?.event === "connected"),
  ).toHaveLength(1);

  here.version = "Command line interface is not enabled.";
  await appSteps("obsidian", signal);
  expect(await statusOf("obsidian")).toBe("needs-steps");
});

it("has no steps for an app that signs in", async () => {
  await setUpFromDirectory({ signal, slug: "linear" });
  expect(await appSteps("linear", signal)).toBeUndefined();
});

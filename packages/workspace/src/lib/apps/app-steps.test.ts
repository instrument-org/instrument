import { ok } from "neverthrow";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";

import { stopwatchEntry } from "../../test/helpers/keyed-app-server";
import { forgetApps } from "../../test/helpers/seed-app";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { appSteps } from "./app-steps";
import {
  applyServedAppCatalog,
  builtInAppCatalogRevision,
  catalogKeyHelp,
  getAppCatalog,
  resetServedAppCatalog,
} from "./catalog";
import { appChanged } from "./changed";
import { createMemoryAppsConfig } from "./memory-config";
import { setUpFromDirectory } from "./set-up";
import { type StepProbes } from "./step-checks";
import { loadApp } from "./store";
import { runAppTest } from "./test-app";
import { withAppMcpClient } from "./mcp/run";
import { catalogWays } from "./ways";

// What this computer answers a step's check with, set by each test in
// place of the apps and commands really on it.
const here = vi.hoisted(() => ({
  answering: [] as string[],
  installed: [] as string[],
  version: "",
}));

vi.mock("./step-probes", () => ({
  stepProbesHere: (): Promise<StepProbes> =>
    Promise.resolve({
      answers: (address: string) =>
        Promise.resolve(here.answering.includes(address)),
      commandFound: () => Promise.resolve(here.version !== ""),
      fileReadable: () => Promise.resolve(false),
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

// The real client, with a server's answer stood in where a test has one.
vi.mock("./mcp/run", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./mcp/run")>();
  return { ...actual, withAppMcpClient: vi.fn(actual.withAppMcpClient) };
});

const apps = getWorkspaceConfig().apps;
const signal = AbortSignal.timeout(10_000);

beforeEach(() => {
  vi.mocked(withAppMcpClient).mockClear();
  here.answering = [];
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
  // Connected, no step is left to show.
  expect(await appSteps("obsidian", signal)).toEqual([]);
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
  expect(
    (await appSteps("obsidian", signal))?.map((each) => each.state),
  ).toEqual(["done", "next"]);
  expect(await statusOf("obsidian")).toBe("needs-steps");
});

it("connects an app its own app serves once the app answers, and waits again when it stops", async () => {
  const address = "http://127.0.0.1:3845/mcp";
  await setUpFromDirectory({ signal, slug: "figma", way: "app" });
  expect((await loadApp("figma"))._unsafeUnwrap().manifest).toMatchObject({
    auth: { kind: "none" },
    type: "mcp",
    url: address,
  });
  // Nothing was asked of the address while its steps wait.
  expect(vi.mocked(withAppMcpClient)).not.toHaveBeenCalled();
  expect(await statusOf("figma")).toBe("needs-steps");
  expect((await appSteps("figma", signal))?.map((each) => each.state)).toEqual([
    "next",
    "later",
  ]);

  here.installed = ["com.figma.Desktop"];
  here.answering = [address];
  vi.mocked(withAppMcpClient).mockResolvedValueOnce(ok([]));
  expect(await appSteps("figma", signal)).toEqual([]);
  expect(await statusOf("figma")).toBe("connected");

  here.answering = [];
  expect((await appSteps("figma", signal))?.map((each) => each.state)).toEqual([
    "done",
    "next",
  ]);
  expect(await statusOf("figma")).toBe("needs-steps");
});

it("asks for the go-ahead to run a server an app ships once its steps are done", async () => {
  await setUpFromDirectory({ signal, slug: "fantastical" });
  expect((await loadApp("fantastical"))._unsafeUnwrap().manifest).toMatchObject(
    {
      macApp: "com.flexibits.fantastical2.mac",
      package:
        "Contents/Helpers/FantasticalMCP.app/Contents/MacOS/FantasticalMCP",
      runtime: "app",
      type: "mcp-local",
    },
  );
  expect(await statusOf("fantastical")).toBe("needs-steps");

  here.installed = ["com.flexibits.fantastical2.mac"];
  expect(
    (await appSteps("fantastical", signal))?.map((each) => each.state),
  ).toEqual(["done"]);
  // Nothing of the app runs until the person allows it.
  expect(await statusOf("fantastical")).toBe("needs-approval");
});

it("walks a package that drives a Mac app through its steps before the go-ahead to run it", async () => {
  await setUpFromDirectory({ signal, slug: "airmail" });
  expect((await loadApp("airmail"))._unsafeUnwrap().manifest).toMatchObject({
    macApp: "it.bloop.airmail2",
    package: "airmail-mcp",
    runtime: "node",
    type: "mcp-local",
  });
  expect(await statusOf("airmail")).toBe("needs-steps");

  here.installed = ["it.bloop.airmail2"];
  expect(
    (await appSteps("airmail", signal))?.map((each) => each.state),
  ).toEqual(["done", "next"]);
  expect(await statusOf("airmail")).toBe("needs-steps");

  here.answering = ["http://127.0.0.1:9876/mcp/health"];
  expect(
    (await appSteps("airmail", signal))?.map((each) => each.state),
  ).toEqual(["done", "done"]);
  expect(await statusOf("airmail")).toBe("needs-approval");
});

it("keeps a step the person marked done, through the go-ahead to run and a look from another window", async () => {
  await setUpFromDirectory({ signal, slug: "busycontacts" });
  here.installed = ["com.busymac.busycontacts"];
  expect(
    (await appSteps("busycontacts", signal))?.map((each) => each.state),
  ).toEqual(["done", "next"]);

  await appSteps("busycontacts", signal, new Set([1]));
  expect(await statusOf("busycontacts")).toBe("needs-approval");

  // Neither the test the go-ahead runs nor another window names the step.
  await runAppTest({ signal, slug: "busycontacts" });
  expect(await statusOf("busycontacts")).toBe("needs-approval");
  expect(
    (await appSteps("busycontacts", signal))?.map((each) => each.state),
  ).toEqual(["done", "done"]);
});

// `app_key` is an auth method no build before the key reads, so those skip
// the entry rather than start its server with no key.
it("does not read an entry whose server reads a key and names no app_key auth method", () => {
  applyServedAppCatalog({
    entries: [
      {
        ...stopwatchEntry("program"),
        authMethods: [{ label: "Stopwatch on this computer", type: "app" }],
      },
    ],
    entriesHash: "",
    revision: new Date(
      Date.parse(builtInAppCatalogRevision()) + 1000,
    ).toISOString(),
  });
  onTestFinished(resetServedAppCatalog);
  expect(getAppCatalog().map((entry) => entry.slug)).not.toContain("stopwatch");
});

// The directory says which variable the server reads its key from, so the
// app waits on the key, which its card asks for, before the go-ahead to run.
it.each([
  ["program", "app", "Contents/MacOS/stopwatch-mcp"],
  ["package", "server", "stopwatch-mcp"],
] as const)(
  "asks for the key a server's %s reads from its environment once its steps are done",
  async (server, wayId, named) => {
    applyServedAppCatalog({
      entries: [stopwatchEntry(server)],
      entriesHash: "",
      revision: new Date(
        Date.parse(builtInAppCatalogRevision()) + 1000,
      ).toISOString(),
    });
    onTestFinished(resetServedAppCatalog);
    const [way] = getAppCatalog().flatMap(catalogWays);
    expect([way?.id, way?.steps.map((step) => step.action)]).toEqual([
      wayId,
      [
        { open: "https://stopwatch.example/download" },
        { openApp: "com.example.stopwatch" },
        { key: true },
        { allowRun: true },
      ],
    ]);

    await setUpFromDirectory({ signal, slug: "stopwatch" });
    expect((await loadApp("stopwatch"))._unsafeUnwrap().manifest).toMatchObject(
      {
        auth: { envVar: "STOPWATCH_TOKEN", kind: "env" },
        macApp: "com.example.stopwatch",
        package: named,
      },
    );
    expect(await statusOf("stopwatch")).toBe("needs-steps");

    here.installed = ["com.example.stopwatch"];
    await appSteps("stopwatch", signal, new Set([1]));
    expect(await statusOf("stopwatch")).toBe("needs-key");
    expect(catalogKeyHelp("stopwatch", named)).toEqual({ keyName: "token" });
  },
);

it("has no steps for an app that signs in", async () => {
  await setUpFromDirectory({ signal, slug: "linear" });
  expect(await appSteps("linear", signal)).toBeUndefined();
});

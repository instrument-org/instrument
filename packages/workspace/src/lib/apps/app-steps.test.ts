import { type WorkspaceAppsConfig } from "../../types";
import { err, ok } from "neverthrow";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";

import { stopwatchEntry } from "../../test/helpers/keyed-app-server";
import { forgetApps } from "../../test/helpers/seed-app";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { appSteps, stepUndoneAfterFailedCall } from "./app-steps";
import {
  applyServedAppCatalog,
  builtInAppCatalogRevision,
  catalogKeyHelp,
  getAppCatalog,
  resetServedAppCatalog,
} from "./catalog";
import { appChanged } from "./changed";
import { recordConnection } from "./connection";
import { createMemoryAppsConfig } from "./memory-config";
import { withLocalMcpClient } from "./mcp/client";
import { prepareLocalServer } from "./mcp/local-server";
import { catalogEntryLocalServer } from "./catalog-setups";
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

// A server on this computer as it really starts, with a test's own in place
// of one it has allowed: nothing here installs or runs a program.
vi.mock("./mcp/local-server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./mcp/local-server")>();
  return { ...actual, prepareLocalServer: vi.fn(actual.prepareLocalServer) };
});
vi.mock("./mcp/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./mcp/client")>();
  return { ...actual, withLocalMcpClient: vi.fn(actual.withLocalMcpClient) };
});

let apps: WorkspaceAppsConfig = createMemoryAppsConfig();
const signal = AbortSignal.timeout(10_000);

beforeEach(() => {
  vi.mocked(withAppMcpClient).mockClear();
  here.answering = [];
  here.installed = [];
  here.version = "";
  apps = createMemoryAppsConfig();
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    apps,
  });
});

afterEach(async () => {
  apps = createMemoryAppsConfig();
  setWorkspaceConfig({ ...getWorkspaceConfig(), apps });
  await forgetApps();
});

const statusOf = async (slug: string) =>
  (await apps.connections.get(slug))?.status;

it("connects an app reached by a command once its last step is done, and waits again when one stops passing", async () => {
  await setUpFromDirectory({ apps, signal, slug: "obsidian" });
  expect((await loadApp("obsidian"))._unsafeUnwrap().manifest).toMatchObject({
    command: "obsidian",
    type: "cli",
  });
  expect(await statusOf("obsidian")).toBe("needs-steps");
  expect((await appSteps(apps, "obsidian", signal))?.map((each) => each.state))
    .toMatchInlineSnapshot(`
    [
      "next",
      "later",
    ]
  `);

  here.installed = ["md.obsidian"];
  here.version = "Command line interface is not enabled.";
  expect(
    (await appSteps(apps, "obsidian", signal))?.map((each) => each.state),
  ).toEqual(["done", "next"]);
  expect(await statusOf("obsidian")).toBe("needs-steps");

  here.version = "1.15.1 (installer 1.15.1)";
  // Connected, no step is left to show.
  expect(await appSteps(apps, "obsidian", signal)).toEqual([]);
  expect(await statusOf("obsidian")).toBe("connected");
  // Said once, to the chat whose card waits on it.
  expect(vi.mocked(appChanged).mock.calls).toContainEqual([
    apps,
    "obsidian",
    { event: "connected" },
  ]);
  await appSteps(apps, "obsidian", signal);
  expect(
    vi
      .mocked(appChanged)
      .mock.calls.filter(([, , happened]) => happened?.event === "connected"),
  ).toHaveLength(1);

  here.version = "Command line interface is not enabled.";
  expect(
    (await appSteps(apps, "obsidian", signal))?.map((each) => each.state),
  ).toEqual(["done", "next"]);
  expect(await statusOf("obsidian")).toBe("needs-steps");
});

it("connects an app its own app serves once the app answers, and waits again when it stops", async () => {
  const address = "http://127.0.0.1:3845/mcp";
  await setUpFromDirectory({ apps, signal, slug: "figma", way: "app" });
  expect((await loadApp("figma"))._unsafeUnwrap().manifest).toMatchObject({
    auth: { kind: "none" },
    type: "mcp",
    url: address,
  });
  // Nothing was asked of the address while its steps wait.
  expect(vi.mocked(withAppMcpClient)).not.toHaveBeenCalled();
  expect(await statusOf("figma")).toBe("needs-steps");
  expect(
    (await appSteps(apps, "figma", signal))?.map((each) => each.state),
  ).toEqual(["next", "later"]);

  here.installed = ["com.figma.Desktop"];
  here.answering = [address];
  vi.mocked(withAppMcpClient).mockResolvedValueOnce(ok([]));
  expect(await appSteps(apps, "figma", signal)).toEqual([]);
  expect(await statusOf("figma")).toBe("connected");

  here.answering = [];
  expect(
    (await appSteps(apps, "figma", signal))?.map((each) => each.state),
  ).toEqual(["done", "next"]);
  expect(await statusOf("figma")).toBe("needs-steps");
});

it("puts a connected app back on its steps after a failed call finds one undone, and leaves one whose steps hold", async () => {
  const address = "http://127.0.0.1:3845/mcp";
  await setUpFromDirectory({ apps, signal, slug: "figma", way: "app" });
  // Not connected yet, a failed call has nothing to put back.
  expect(
    await stepUndoneAfterFailedCall(apps, "figma", signal),
  ).toBeUndefined();
  expect(await statusOf("figma")).toBe("needs-steps");

  here.installed = ["com.figma.Desktop"];
  here.answering = [address];
  vi.mocked(withAppMcpClient).mockResolvedValueOnce(ok([]));
  await appSteps(apps, "figma", signal);
  vi.mocked(withAppMcpClient).mockClear();

  // The call failed for a reason of its own: the steps still read done.
  expect(
    await stepUndoneAfterFailedCall(apps, "figma", signal),
  ).toBeUndefined();
  expect(await statusOf("figma")).toBe("connected");
  expect(vi.mocked(withAppMcpClient)).not.toHaveBeenCalled();

  here.answering = [];
  const undone = await stepUndoneAfterFailedCall(apps, "figma", signal);
  expect(await statusOf("figma")).toBe("needs-steps");
  expect(undone).toBeTypeOf("string");
  expect(undone).toBe(
    (await appSteps(apps, "figma", signal))?.find(
      (each) => each.state === "next",
    )?.step.text,
  );
});

it("asks for the go-ahead to run a server an app ships once its steps are done", async () => {
  await setUpFromDirectory({ apps, signal, slug: "fantastical" });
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
    (await appSteps(apps, "fantastical", signal))?.map((each) => each.state),
  ).toEqual(["done"]);
  // Nothing of the app runs until the person allows it.
  expect(await statusOf("fantastical")).toBe("needs-approval");
});

it("runs a server an app ships once its steps are done, on a go-ahead given while they waited", async () => {
  await setUpFromDirectory({ apps, signal, slug: "fantastical" });
  const { manifestHash } = (await loadApp("fantastical"))._unsafeUnwrap();
  // What Connect leaves on a card that said what would run.
  await recordConnection(apps, "fantastical", {
    approvedManifestHash: manifestHash,
    status: "needs-steps",
  });
  // A look at the steps while one is still undone keeps the go-ahead.
  await runAppTest({ apps, signal, slug: "fantastical" });
  expect(await statusOf("fantastical")).toBe("needs-steps");
  expect(vi.mocked(prepareLocalServer)).not.toHaveBeenCalled();

  here.installed = ["com.flexibits.fantastical2.mac"];
  vi.mocked(prepareLocalServer).mockResolvedValueOnce(
    ok({ args: [], command: "FantasticalMCP", env: {} }),
  );
  vi.mocked(withLocalMcpClient).mockResolvedValueOnce(ok([]));
  expect(await appSteps(apps, "fantastical", signal)).toEqual([]);
  expect(await statusOf("fantastical")).toBe("connected");
});

it("walks a package that drives a Mac app through its steps before the go-ahead to run it", async () => {
  await setUpFromDirectory({ apps, signal, slug: "airmail" });
  expect((await loadApp("airmail"))._unsafeUnwrap().manifest).toMatchObject({
    macApp: "it.bloop.airmail2",
    package: "airmail-mcp",
    runtime: "node",
    type: "mcp-local",
  });
  expect(await statusOf("airmail")).toBe("needs-steps");

  here.installed = ["it.bloop.airmail2"];
  expect(
    (await appSteps(apps, "airmail", signal))?.map((each) => each.state),
  ).toEqual(["done", "next"]);
  expect(await statusOf("airmail")).toBe("needs-steps");

  here.answering = ["http://127.0.0.1:9876/mcp/health"];
  expect(
    (await appSteps(apps, "airmail", signal))?.map((each) => each.state),
  ).toEqual(["done", "done"]);
  expect(await statusOf("airmail")).toBe("needs-approval");
});

it("keeps a step the person marked done, through the go-ahead to run and a look from another window", async () => {
  await setUpFromDirectory({ apps, signal, slug: "busycontacts" });
  here.installed = ["com.busymac.busycontacts"];
  expect(
    (await appSteps(apps, "busycontacts", signal))?.map((each) => each.state),
  ).toEqual(["done", "next"]);

  await appSteps(apps, "busycontacts", signal, new Set([1]));
  expect(await statusOf("busycontacts")).toBe("needs-approval");

  // Neither the test the go-ahead runs nor another window names the step.
  await runAppTest({ apps, signal, slug: "busycontacts" });
  expect(await statusOf("busycontacts")).toBe("needs-approval");
  expect(
    (await appSteps(apps, "busycontacts", signal))?.map((each) => each.state),
  ).toEqual(["done", "done"]);
});

it("asks again for a step nothing can check when the server does not start, and connects once it does", async () => {
  await setUpFromDirectory({ apps, signal, slug: "busycontacts" });
  const { manifestHash } = (await loadApp("busycontacts"))._unsafeUnwrap();
  await recordConnection(apps, "busycontacts", {
    approvedManifestHash: manifestHash,
    status: "needs-steps",
  });
  here.installed = ["com.busymac.busycontacts"];
  const isStarting = { value: false };
  vi.mocked(withAppMcpClient).mockImplementation(() =>
    Promise.resolve(
      isStarting.value
        ? ok([])
        : err({
            cause: undefined,
            message: "Connection closed",
            reason: "connect" as const,
          }),
    ),
  );
  onTestFinished(() => {
    vi.mocked(withAppMcpClient).mockReset();
  });
  const tried = () => appSteps(apps, "busycontacts", signal, new Set([1]));

  // The card beside the app and the window behind it look together.
  const [states] = await Promise.all([tried(), tried()]);
  expect(states?.map((each) => each.state)).toEqual(["done", "next"]);
  expect(await statusOf("busycontacts")).toBe("needs-steps");
  expect(vi.mocked(withAppMcpClient)).toHaveBeenCalledOnce();

  isStarting.value = true;
  expect(await tried()).toEqual([]);
  expect(await statusOf("busycontacts")).toBe("connected");

  // The setting still on, a call that failed otherwise leaves it connected.
  expect(
    await stepUndoneAfterFailedCall(apps, "busycontacts", signal, "connect"),
  ).toBeUndefined();
  expect(await statusOf("busycontacts")).toBe("connected");

  isStarting.value = false;
  expect(
    await stepUndoneAfterFailedCall(apps, "busycontacts", signal, "connect"),
  ).toContain("Turn on Automation");
  expect(await statusOf("busycontacts")).toBe("needs-steps");
});

it("asks for the key of a server its app serves once its steps are done", async () => {
  await setUpFromDirectory({ apps, signal, slug: "logseq" });
  here.installed = ["com.logseq.logseq"];
  here.answering = ["http://127.0.0.1:12315/mcp"];
  await appSteps(apps, "logseq", signal);
  expect(await statusOf("logseq")).toBe("needs-key");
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

    await setUpFromDirectory({ apps, signal, slug: "stopwatch" });
    expect((await loadApp("stopwatch"))._unsafeUnwrap().manifest).toMatchObject(
      {
        auth: { envVar: "STOPWATCH_TOKEN", kind: "env" },
        macApp: "com.example.stopwatch",
        package: named,
      },
    );
    expect(await statusOf("stopwatch")).toBe("needs-steps");

    here.installed = ["com.example.stopwatch"];
    await appSteps(apps, "stopwatch", signal, new Set([1]));
    expect(await statusOf("stopwatch")).toBe("needs-key");
    expect(catalogKeyHelp("stopwatch", named)).toEqual({ keyName: "token" });
  },
);

// What a service's card says would run before anything is set up, which is
// what its Connect allows.
it.each([
  ["program", { inApp: true, runs: "the server that comes with Stopwatch" }],
  ["package", { inApp: false, runs: "the npm package stopwatch-mcp" }],
] as const)(
  "names the %s a service's Connect would run on this computer",
  (server, named) => {
    applyServedAppCatalog({
      entries: [stopwatchEntry(server)],
      entriesHash: "",
      revision: new Date(
        Date.parse(builtInAppCatalogRevision()) + 1000,
      ).toISOString(),
    });
    onTestFinished(resetServedAppCatalog);
    expect(getAppCatalog().map(catalogEntryLocalServer)).toEqual([named]);
  },
);

it("names no server for a service that signs in or is one of the Mac's own apps", () => {
  expect(
    getAppCatalog()
      .filter((entry) => ["apple-notes", "linear"].includes(entry.slug))
      .map(catalogEntryLocalServer),
  ).toEqual([undefined, undefined]);
});

it("has no steps for an app that signs in", async () => {
  await setUpFromDirectory({ apps, signal, slug: "linear" });
  expect(await appSteps(apps, "linear", signal)).toBeUndefined();
});

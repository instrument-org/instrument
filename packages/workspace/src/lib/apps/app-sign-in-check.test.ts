import ms from "ms";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";

import { forgetApps, seedApp } from "../../test/helpers/seed-app";
import { noteConnection, resetConnectionDrops } from "../connection-drops";
import { setWorkspaceInFront } from "../in-front";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { workspacePlaces } from "../workspace-places";
import { forgetThenPublish, startAppSignInChecks } from "./app-sign-in-check";
import { forgetRemovedApps } from "./connection";
import { AppSlugSchema } from "./manifest";
import { createMemoryAppsConfig } from "./memory-config";
import { checkAppSignIns } from "./sign-in-lost";
import { appKey, appsStore } from "./store";

vi.mock(import("./sign-in-lost"), async (importOriginal) => ({
  ...(await importOriginal()),
  checkAppSignIns: vi.fn(),
}));

const asked = vi.mocked(checkAppSignIns);

beforeEach(() => {
  asked.mockReset().mockResolvedValue([]);
});

afterEach(() => {
  setWorkspaceInFront(false);
  resetConnectionDrops();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Runs the checks on a clock the test moves. */
function start() {
  vi.useFakeTimers({ now: ms("1 day") });
  onTestFinished(startAppSignInChecks());
}

it("asks at the start, then as a window comes forward once the last look is stale", async () => {
  start();
  expect(asked).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(ms("14 minutes"));
  setWorkspaceInFront(true);
  setWorkspaceInFront(false);
  expect(asked).toHaveBeenCalledTimes(1);

  await vi.advanceTimersByTimeAsync(ms("2 minutes"));
  expect(asked).toHaveBeenCalledTimes(1);
  setWorkspaceInFront(true);
  expect(asked).toHaveBeenCalledTimes(2);
  // Left in front, it asks nobody until a window next comes forward.
  await vi.advanceTimersByTimeAsync(ms("1 hour"));
  expect(asked).toHaveBeenCalledTimes(2);
  setWorkspaceInFront(true);
  expect(asked).toHaveBeenCalledTimes(3);
});

it("asks nobody offline, and again as a window next comes forward", () => {
  noteConnection(false);
  start();
  setWorkspaceInFront(true);
  expect(asked).not.toHaveBeenCalled();

  noteConnection(true);
  setWorkspaceInFront(true);
  expect(asked).toHaveBeenCalledTimes(1);
});

it("counts a look that couldn't read what is stored as none, and asks again", async () => {
  vi.spyOn(console, "warn").mockReturnValue();
  asked.mockRejectedValueOnce(new Error("EBUSY"));
  start();
  await vi.advanceTimersByTimeAsync(0);

  setWorkspaceInFront(true);

  expect(asked).toHaveBeenCalledTimes(2);
});

it("forgets an app removed before the start and one removed since, and publishes where the others stand", async () => {
  vi.spyOn(console, "info").mockReturnValue();
  const { apps } = getWorkspaceConfig();
  const { deviceId } = workspacePlaces();
  await forgetApps();
  await forgetRemovedApps();
  const config = createMemoryAppsConfig();
  setWorkspaceConfig({ ...getWorkspaceConfig(), apps: config });
  onTestFinished(async () => {
    setWorkspaceConfig({ ...getWorkspaceConfig(), apps });
    await forgetApps();
  });
  const setup = {
    auth: { kind: "none" },
    type: "mcp",
    url: "https://mcp.example.com",
  };
  for (const slug of ["notes", "plans", "tasks"]) {
    await seedApp(slug, { name: slug, setup });
    await config.connections.change(slug, () => ({
      status: "connected",
      updatedAt: 1,
    }));
  }
  const store = await appsStore();
  const remove = (slug: string) =>
    store.apply([{ key: appKey(AppSlugSchema.parse(slug)), t: "del" }]);
  await remove("notes");

  await forgetThenPublish();

  expect(await config.storedFor()).toEqual(["plans", "tasks"]);
  expect(store.get(`sign-in/${deviceId}/plans`)).toMatchObject({
    status: "connected",
  });

  await remove("plans");
  await vi.waitFor(async () => {
    expect(await config.storedFor()).toEqual(["tasks"]);
  });
});

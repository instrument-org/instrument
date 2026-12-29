import ms from "ms";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";

import { forgetApps, seedApp } from "../../test/helpers/seed-app";
import { noteConnection, resetConnectionDrops } from "../connection-drops";
import { setWorkspaceInFront } from "../in-front";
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

const apps = createMemoryAppsConfig();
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
  onTestFinished(startAppSignInChecks(apps));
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
  const { deviceId } = workspacePlaces();
  await forgetApps();
  await forgetRemovedApps(apps);
  onTestFinished(forgetApps);
  const setup = {
    auth: { kind: "none" },
    type: "mcp",
    url: "https://mcp.example.com",
  };
  for (const slug of ["notes", "plans", "tasks"]) {
    await seedApp(slug, { name: slug, setup });
    await apps.connections.change(slug, () => ({
      status: "connected",
      updatedAt: 1,
    }));
  }
  const store = await appsStore();
  const remove = (slug: string) =>
    store.apply([{ key: appKey(AppSlugSchema.parse(slug)), t: "del" }]);
  await remove("notes");

  await forgetThenPublish(apps);

  expect(await apps.storedFor()).toEqual(["plans", "tasks"]);
  expect(store.get(`sign-in/${deviceId}/plans`)).toMatchObject({
    status: "connected",
  });

  await remove("plans");
  await vi.waitFor(async () => {
    expect(await apps.storedFor()).toEqual(["tasks"]);
  });
});

it("rewrites a name an earlier build numbered, stamped so a later change elsewhere stands", async () => {
  await forgetApps();
  onTestFinished(forgetApps);
  await seedApp("mercury-2", {
    name: "Mercury 2",
    setup: { service: "mercury", type: "web", url: "https://app.mercury.com" },
  });
  const store = await appsStore();
  const key = appKey(AppSlugSchema.parse("mercury-2"));
  const written = store.changedAt(key)?.getTime() ?? 0;

  await forgetThenPublish(apps);

  expect(store.get(key)).toMatchObject({ name: "Mercury" });
  expect(store.changedAt(key)?.getTime()).toBe(written + 1);
});

import { err, ok } from "neverthrow";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import { forgetApps, seedApp } from "../../test/helpers/seed-app";
import { type WorkspaceAppsConfig } from "../../types";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { workspacePlaces } from "../workspace-places";
import { recordConnection } from "./connection";
import { type AppManifest, AppSlugSchema } from "./manifest";
import { createMemoryAppsConfig } from "./memory-config";
import { withAppMcpClient } from "./mcp/run";
import { SignInAgainError } from "./mcp/sign-in-again-error";
import { checkAppSignIns, noteSignInLost, signInLost } from "./sign-in-lost";
import { noteSignInReplaced, watchSignIn } from "./sign-in-watch";
import { memoryOAuth } from "../../test/helpers/memory-sign-in-pages";
import { appsStore, loadApp, writeApp } from "./store";

vi.mock("./mcp/run", () => ({ withAppMcpClient: vi.fn() }));

const originalApps = getWorkspaceConfig().apps;

const oauthMcp: AppManifest = {
  auth: { kind: "oauth" },
  type: "mcp",
  url: "https://mcp.example.com/mcp",
};

const keyedMcp: AppManifest = {
  auth: { kind: "bearer" },
  type: "mcp",
  url: "https://mcp.example.com/mcp",
};

function useApps(apps: WorkspaceAppsConfig) {
  setWorkspaceConfig({ ...getWorkspaceConfig(), apps });
}

async function writeConnectedApp(slug: string, manifest: AppManifest) {
  await writeApp({
    guide: "A service.\n",
    manifest,
    name: slug,
    slug: AppSlugSchema.parse(slug),
  });
  const app = await loadApp(slug);
  await recordConnection(slug, {
    connectedAt: 1000,
    manifestHash: app._unsafeUnwrap().manifestHash,
    status: "connected",
  });
}

beforeEach(() => {
  useApps({
    ...createMemoryAppsConfig(),
    oauth: memoryOAuth(),
  });
});

afterEach(() => {
  setWorkspaceConfig({ ...getWorkspaceConfig(), apps: originalApps });
  vi.mocked(withAppMcpClient).mockReset();
});

describe("signInLost", () => {
  it.each([
    [
      "a refused refresh",
      { cause: new SignInAgainError("x"), reason: "unauthorized" },
      true,
    ],
    ["unauthorized after the refresh", { reason: "unauthorized" }, true],
    ["a server that is not there", { reason: "connect" }, false],
    ["a forbidden answer", { reason: "forbidden" }, false],
  ])("on %s", (_, failure, lost) => {
    expect(signInLost(oauthMcp, failure)).toBe(lost);
  });

  it("never applies to an app that takes a key", () => {
    expect(signInLost(keyedMcp, { reason: "unauthorized" })).toBe(false);
  });
});

describe("noteSignInLost", () => {
  it("moves a connected app to needing its sign-in and keeps when it connected", async () => {
    await writeConnectedApp("notion", oauthMcp);

    await noteSignInLost("notion", watchSignIn("notion"));

    expect(
      await getWorkspaceConfig().apps.connections.get("notion"),
    ).toMatchObject({
      connectedAt: 1000,
      manifestHash: undefined,
      status: "needs-sign-in",
    });
  });

  it("leaves an app that was never connected as it stands", async () => {
    await recordConnection("notion", { status: "declined" });

    await noteSignInLost("notion", watchSignIn("notion"));

    expect(
      await getWorkspaceConfig().apps.connections.get("notion"),
    ).toMatchObject({
      status: "declined",
    });
  });
});

describe("checkAppSignIns", () => {
  it("writes down the apps whose sign-in the server refuses, and only those", async () => {
    await writeConnectedApp("refused", oauthMcp);
    await writeConnectedApp("unreachable", oauthMcp);
    await writeConnectedApp("keyed", keyedMcp);
    vi.mocked(withAppMcpClient).mockImplementation(({ slug }) =>
      Promise.resolve(
        slug === "refused"
          ? err({
              cause: new SignInAgainError("x"),
              message: "401",
              reason: "unauthorized",
            })
          : slug === "unreachable"
            ? err({ message: "ECONNREFUSED", reason: "connect" })
            : ok([]),
      ),
    );

    const lost = await checkAppSignIns({});

    expect(lost).toEqual([{ slug: "refused", why: "no-sign-in" }]);
    const connections = await getWorkspaceConfig().apps.connections.list();
    expect(connections["refused"]?.status).toBe("needs-sign-in");
    expect(connections["unreachable"]?.status).toBe("connected");
    expect(connections["keyed"]?.status).toBe("connected");
    // A keyed app is never asked: its key is the test's to judge.
    expect(
      vi.mocked(withAppMcpClient).mock.calls.map(([call]) => call.slug),
    ).toEqual(["refused", "unreachable"]);
  });

  it("asks nobody and marks nobody while what is stored for the apps can't be read", async () => {
    await writeConnectedApp("refused", oauthMcp);
    const { apps } = getWorkspaceConfig();
    vi.spyOn(apps, "storedFor").mockRejectedValue(new Error("EBUSY"));

    await expect(checkAppSignIns()).rejects.toThrow("EBUSY");

    expect(withAppMcpClient).not.toHaveBeenCalled();
    expect((await apps.connections.get("refused"))?.status).toBe("connected");
  });

  it("leaves an app signed in again while the service refused the sign-in before", async () => {
    await writeConnectedApp("refused", oauthMcp);
    vi.mocked(withAppMcpClient).mockImplementationOnce(() => {
      noteSignInReplaced("refused");
      return Promise.resolve(
        err({ message: "refused", reason: "unauthorized" as const }),
      );
    });

    expect(await checkAppSignIns()).toEqual([]);
    expect(
      (await getWorkspaceConfig().apps.connections.get("refused"))?.status,
    ).toBe("connected");
  });

  it("finds a further connection's lapsed sign-in, and publishes it as its own", async () => {
    onTestFinished(forgetApps);
    await writeConnectedApp("asana", keyedMcp);
    await seedApp("asana.api", {
      name: "Asana",
      setup: {
        auth: { kind: "oauth" },
        test: { path: "/users/me" },
        type: "api",
        url: "https://app.asana.com/api/1.0",
      },
    });
    await recordConnection("asana.api", {
      manifestHash: (await loadApp("asana.api"))._unsafeUnwrap().manifestHash,
      status: "connected",
    });

    // Its tokens are gone (`emptyOAuthStore`), so nothing is asked.
    expect(await checkAppSignIns({})).toEqual([
      { slug: "asana.api", why: "no-sign-in" },
    ]);
    const { apps } = getWorkspaceConfig();
    const { deviceId } = workspacePlaces();
    const connections = await apps.connections.list();
    expect(connections["asana.api"]?.status).toBe("needs-sign-in");
    expect(connections["asana"]?.status).toBe("connected");
    expect(
      (await appsStore()).get(`sign-in/${deviceId}/asana.api`),
    ).toMatchObject({ status: "needs-sign-in" });
  });
});

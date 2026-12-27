import {
  createProxyRoutes,
  installProxyDispatcher,
  type ProxyRoute,
} from "@instrument-org/workspace/system-proxy";
import { type StartValues } from "@instrument-org/workspace/workspace-host-protocol";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** Main's login shell read, as the test drives it. */
const shell = vi.hoisted(() => {
  let settle = () => {};
  const state = {
    answered: false,
    path: "/saved/bin",
    ready: Promise.resolve(),
    restart() {
      state.answered = false;
      state.ready = new Promise<void>((resolve) => {
        settle = resolve;
      });
    },
    settle(path: string) {
      state.answered = true;
      state.path = path;
      settle();
    },
  };
  return state;
});
const posted = vi.hoisted((): unknown[] => []);

vi.mock("electron", () => ({}));
vi.mock("@instrument-org/workspace/electron", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@instrument-org/workspace/electron")
  >()),
  loginShellAnswered: () => shell.answered,
  programSearchPath: () => shell.path,
  shellPathReady: () => shell.ready,
}));
vi.mock("../tell-host", () => ({
  postToHost: (message: unknown) => {
    posted.push(message);
  },
}));
vi.mock("../setup-state", () => ({ setupStillAsks: () => true }));
vi.mock("../file-open-target", () => ({
  findInstalledMacApps: (bundleIds: string[]) =>
    Promise.resolve(new Set(bundleIds.filter((id) => id.startsWith("on.")))),
}));

const { hostSetupService } = await import("./host-setup");

// Only passed through: the host reads them, not this service.
const values = { appVersion: "1.0.0" } as StartValues;

beforeEach(() => {
  posted.length = 0;
  shell.restart();
});

describe("main's side of the host's setup", () => {
  it("tells a host started before the login shell answered its PATH once it does", async () => {
    const service = hostSetupService({ startValues: () => values });

    expect(await service.startValues()).toEqual({
      loginShellAnswered: false,
      programSearchPath: "/saved/bin",
      setupAsks: true,
      values,
    });
    await Promise.resolve();
    expect(posted).toEqual([]);

    shell.settle("/shell/bin");
    await vi.waitFor(() => {
      expect(posted).toEqual([
        { path: "/shell/bin", type: "programSearchPath" },
      ]);
    });
  });

  it("tells a host started after the login shell answered nothing more", async () => {
    shell.settle("/shell/bin");
    const service = hostSetupService({ startValues: () => values });

    expect(await service.startValues()).toMatchObject({
      loginShellAnswered: true,
      programSearchPath: "/shell/bin",
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(posted).toEqual([]);
  });

  it("fails a proxy route whose lookup failed, and answers the next that works", async () => {
    const lookUp = vi
      .fn<() => Promise<ProxyRoute>>()
      .mockRejectedValueOnce(new Error("no PAC"))
      .mockResolvedValue({ kind: "proxy", uri: "http://corp:8080" });
    installProxyDispatcher({
      routes: createProxyRoutes({ log: () => {}, lookUp }),
    });
    const service = hostSetupService({ startValues: () => values });

    await expect(service.proxyRoute("https://a.example")).rejects.toThrow(
      "no PAC",
    );
    expect(await service.proxyRoute("https://a.example")).toEqual({
      kind: "proxy",
      uri: "http://corp:8080",
    });
  });

  it("answers installed apps as the system names them", async () => {
    const service = hostSetupService({ startValues: () => values });
    expect(await service.installedApps(["on.mail", "off.notes"])).toEqual([
      "on.mail",
    ]);
  });
});

import { call, os } from "@orpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { type InitialRPCContext } from "../context";
import { forgetAlwaysOpenAppLinks, openAppLink } from "./app-links";

const mocks = vi.hoisted(() => ({
  opened: [] as string[],
  openedIn: [] as unknown[],
  preferences: new Map<string, string[]>(),
}));

vi.mock("@/electron-main/rpc/base", () => ({ base: os }));
vi.mock("@/electron-main/lib/held-opens", () => ({ opensHeld: () => false }));
vi.mock("@/electron-main/lib/open-path", () => ({
  openPathOnComputer: (target: string, options: unknown) => {
    mocks.openedIn.push([target, options]);
    return Promise.resolve("");
  },
}));
vi.mock("@/electron-main/stores/workspace/preferences", () => ({
  getWorkspacePreferences: () => ({
    get: (key: string) => mocks.preferences.get(key) ?? [],
    set: (key: string, value: string[]) => mocks.preferences.set(key, value),
  }),
}));
vi.mock("electron", () => ({
  shell: {
    openExternal: (url: string) => {
      mocks.opened.push(url);
      return Promise.resolve();
    },
  },
}));

// Nothing of the context is read on these paths.
const options = { context: {} as unknown as InitialRPCContext };

const openLink = (input: { answer?: "always" | "once"; url: string }) =>
  call(openAppLink, input, options);

beforeEach(() => {
  mocks.opened.length = 0;
  mocks.openedIn.length = 0;
  mocks.preferences.clear();
});

describe("openAppLink", () => {
  it("opens nothing unasked for a scheme no one chose to always open", async () => {
    expect(await openLink({ url: "slack://open" })).toEqual({
      opened: false,
    });
    expect(mocks.opened).toEqual([]);
  });

  it("opens once when the person said to, remembering nothing", async () => {
    expect(await openLink({ answer: "once", url: "slack://open" })).toEqual({
      opened: true,
    });
    expect(await openLink({ url: "slack://open" })).toEqual({
      opened: false,
    });
    expect(mocks.opened).toEqual(["slack://open"]);
  });

  it("opens every link of a scheme unasked once the person said always", async () => {
    await openLink({ answer: "always", url: "slack://open" });
    await openLink({ answer: "always", url: "SLACK://channel" });

    expect(mocks.preferences.get("alwaysOpenAppLinkSchemes")).toEqual([
      "slack:",
    ]);
    expect(await openLink({ url: "slack://user?id=U1" })).toEqual({
      opened: true,
    });
    expect(await openLink({ url: "vscode://file/a" })).toEqual({
      opened: false,
    });
    expect(mocks.opened).toEqual([
      "slack://open",
      "SLACK://channel",
      "slack://user?id=U1",
    ]);
  });

  it("opens a Maps link in Maps unasked, and never through the browser", async () => {
    const url = "https://maps.apple.com/place?place-id=I123";
    expect(await openLink({ url })).toEqual({ opened: true });
    expect(mocks.openedIn).toEqual([
      [url, { appPath: "/System/Applications/Maps.app" }],
    ]);
    expect(mocks.opened).toEqual([]);
  });

  it("refuses a link that is not another app's", async () => {
    await expect(
      openLink({ answer: "always", url: "https://example.com" }),
    ).rejects.toThrow();
    expect(mocks.opened).toEqual([]);
  });
});

describe("forgetAlwaysOpenAppLinks", () => {
  it("asks again for the scheme it is given and no other", async () => {
    mocks.preferences.set("alwaysOpenAppLinkSchemes", ["slack:", "vscode:"]);

    await call(forgetAlwaysOpenAppLinks, { scheme: "slack:" }, options);

    expect(await openLink({ url: "slack://open" })).toEqual({
      opened: false,
    });
    expect(await openLink({ url: "vscode://file/a" })).toEqual({
      opened: true,
    });
  });

  it("asks again for every scheme when given none", async () => {
    mocks.preferences.set("alwaysOpenAppLinkSchemes", ["slack:", "vscode:"]);

    await call(forgetAlwaysOpenAppLinks, {}, options);

    expect(mocks.preferences.get("alwaysOpenAppLinkSchemes")).toEqual([]);
  });
});

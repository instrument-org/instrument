import path from "node:path";
import { describe, expect, it, vi } from "vitest";

import { getWorkspaceConfig, setWorkspaceConfig } from "./workspace-config";
import {
  installPlaces,
  workspacePlaces,
  workspacePlacesOf,
} from "./workspace-places";

describe("workspacePlaces", () => {
  it("answers places nothing can change, however deep", () => {
    installPlaces({
      ...workspacePlaces(),
      macAppsServer: { args: ["main.js"], command: "node" },
    });

    const places = workspacePlaces();

    expect(() => Object.assign(places, { appVersion: "9.9.9" })).toThrow(
      TypeError,
    );
    expect(() => {
      Reflect.apply(Array.prototype.push, places.macAppsServer?.args, ["-x"]);
    }).toThrow(TypeError);
  });

  it("throws until the process has installed its places", async () => {
    vi.resetModules();
    const fresh = await import("./workspace-places");

    expect(() => fresh.workspacePlaces()).toThrow(
      "The workspace's places have not been installed",
    );
  });

  it("answers what the published config has of them", () => {
    installPlaces({
      ...workspacePlaces(),
      outputDir: workspacePlaces().rootDir,
    });

    setWorkspaceConfig({ ...getWorkspaceConfig(), appVersion: "9.9.9" });

    expect(workspacePlaces().appVersion).toBe("9.9.9");
    expect(workspacePlaces().outputDir).toBeUndefined();
  });
});

describe("workspacePlacesOf", () => {
  it("reads chats in the machine folder where a copier copies them, and in the workspace where none does", () => {
    const values = workspacePlaces();

    expect(workspacePlacesOf(values, { isCopied: true }).chatsDir).toBe(
      path.join(values.workspaceMachineDir, "records", "chats"),
    );
    expect(workspacePlacesOf(values, { isCopied: false }).chatsDir).toBe(
      path.join(values.rootDir, ".instrument", "chats"),
    );
  });
});

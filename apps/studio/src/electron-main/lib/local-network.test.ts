import { afterEach, describe, expect, it, vi } from "vitest";

import { localNetworkRuleChanges } from "./local-network";

type Listener = (event: string, filename: null | string) => void;

/** The watch the rules' folder gets, standing in for the watcher worker's. */
const watched = vi.hoisted(() => ({
  close: vi.fn(),
  failWith: undefined as ((error: Error) => void) | undefined,
  folder: undefined as string | undefined,
  listener: undefined as Listener | undefined,
}));
vi.mock("@instrument-org/workspace/permissions", () => ({
  LOCAL_NETWORK_RULES_PATH: "/Library/Preferences/rules/network.plist",
  readLocalNetworkAccess: vi.fn(),
}));
vi.mock("@instrument-org/workspace/files", () => ({
  watch: (folder: string, listener: Listener) => {
    watched.folder = folder;
    watched.listener = listener;
    const watcher = {
      close: watched.close,
      on: (_event: "error", failWith: (error: Error) => void) => {
        watched.failWith = failWith;
        return watcher;
      },
    };
    return watcher;
  },
}));

afterEach(() => {
  watched.failWith = undefined;
  watched.folder = undefined;
  watched.listener = undefined;
});

describe.skipIf(process.platform !== "darwin")(
  "localNetworkRuleChanges",
  () => {
    it("yields once for each rewrite of the rules file, and closes the watch when stopped", async () => {
      const stop = new AbortController();
      const changes = localNetworkRuleChanges(stop.signal);
      const first = changes.next();
      await vi.waitFor(() => {
        expect(watched.folder).toBe("/Library/Preferences/rules");
      });
      watched.listener?.("rename", "other.plist");
      watched.listener?.("rename", "network.plist");
      watched.listener?.("rename", "network.plist");
      await expect(first).resolves.toEqual({ done: false, value: undefined });
      await expect(changes.next()).resolves.toEqual({
        done: false,
        value: undefined,
      });
      const third = changes.next();
      stop.abort();
      await expect(third).resolves.toEqual({ done: true, value: undefined });
      expect(watched.close).toHaveBeenCalledOnce();
    });

    it("ends with the watch's error", async () => {
      const changes = localNetworkRuleChanges(new AbortController().signal);
      const first = changes.next();
      await vi.waitFor(() => {
        expect(watched.failWith).toBeDefined();
      });
      watched.failWith?.(new Error("The watcher worker stopped"));
      await expect(first).rejects.toThrow("The watcher worker stopped");
    });
  },
);

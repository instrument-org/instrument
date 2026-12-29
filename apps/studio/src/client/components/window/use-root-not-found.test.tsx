import { renderWithProviders } from "@/tests/render";
import { act, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const ROOT =
  "/Users/mac-user/Library/Mobile Documents/com~apple~CloudDocs/Trips";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      // The tab's folder hasn't arrived: nothing is at it, and iCloud Drive
      // may still bring it.
      call: (route) =>
        route === "files.missing" ? { missing: [ROOT] } : undefined,
      query: (route) =>
        route === "files.iCloudFileState"
          ? { service: "icloud-drive", state: "waiting" }
          : route === "files.downloadFromCloud"
            ? false
            : undefined,
    },
  ),
}));

import { useRootNotFound } from "./use-root-not-found";

function FolderTab({ listed }: { listed?: object }) {
  return useRootNotFound({
    go: () => undefined,
    hostPathOf: () => ROOT,
    listings: [{ data: listed, isError: true }],
    root: ROOT,
    rootHostPath: ROOT,
    settled: true,
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("useRootNotFound", () => {
  it("waits for a folder still syncing from iCloud Drive, never saying it can't find it", async () => {
    renderWithProviders(<FolderTab />);
    expect(await screen.findByText("Waiting for iCloud Drive")).toBeTruthy();
    expect(screen.getByTitle("Trips")).toBeTruthy();
    expect(screen.queryByText(/Can’t find/)).toBeNull();
  });

  it("can't find a folder it had listed, in place of waiting for it to sync", async () => {
    vi.useFakeTimers();
    renderWithProviders(<FolderTab listed={{ entries: [] }} />);
    // Past main's answer on where the folder stands, which would show the wait.
    // The first pass finds the folder gone, and the second hears from main.
    for (let pass = 0; pass < 2; pass += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
    }
    expect(screen.getByText("Can’t find “Trips”")).toBeTruthy();
    expect(screen.queryByText("Waiting for iCloud Drive")).toBeNull();
  });
});

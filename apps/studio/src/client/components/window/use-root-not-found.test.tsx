import { renderWithProviders } from "@/tests/render";
import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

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

function FolderTab() {
  return useRootNotFound({
    go: () => undefined,
    hostPathOf: () => ROOT,
    listings: [{ isError: true }],
    root: ROOT,
    rootHostPath: ROOT,
    settled: true,
  });
}

describe("useRootNotFound", () => {
  it("waits for a folder still syncing from iCloud Drive, never saying it can't find it", async () => {
    renderWithProviders(<FolderTab />);
    expect(await screen.findByText("Waiting for iCloud Drive")).toBeTruthy();
    expect(screen.getByTitle("Trips")).toBeTruthy();
    expect(screen.queryByText(/Can’t find/)).toBeNull();
  });
});

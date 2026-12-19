import { renderWithProviders } from "@/tests/render";
import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      // A file iCloud Drive hasn't delivered: nothing at its path, and on its way.
      query: (route) =>
        route === "files.iCloudFileState"
          ? "waiting"
          : route === "files.live.info"
            ? null
            : undefined,
    },
  ),
}));

import { LookedAtFile } from "./look-view";

describe("LookedAtFile", () => {
  it("waits for a file still syncing from iCloud Drive in place of its viewer", async () => {
    renderWithProviders(
      <LookedAtFile
        file={{
          hostPath:
            "/Users/mac-user/Library/Mobile Documents/com~apple~CloudDocs/notes.md",
          name: "notes.md",
        }}
      />,
    );
    expect(await screen.findByText("Waiting for “notes.md”")).toBeTruthy();
  });
});

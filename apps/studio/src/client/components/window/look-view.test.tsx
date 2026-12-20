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
          ? { service: "dropbox", state: "waiting" }
          : route === "files.live.info"
            ? null
            : undefined,
    },
  ),
}));

import { LookedAtFile } from "./look-view";

describe("LookedAtFile", () => {
  it("waits for a file still syncing from its cloud service in place of its viewer", async () => {
    renderWithProviders(
      <LookedAtFile
        file={{
          hostPath: "/Users/mac-user/Library/CloudStorage/Dropbox/notes.md",
          name: "notes.md",
        }}
      />,
    );
    expect(await screen.findByText("Waiting for Dropbox")).toBeTruthy();
    expect(screen.getByTitle("notes.md")).toBeTruthy();
    expect(
      screen.getByText("The file opens here when it’s ready."),
    ).toBeTruthy();
  });
});

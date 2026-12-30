import { renderWithProviders } from "@/tests/render";
import { screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { LostFolderPage } from "./lost-folder";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    { query: () => null },
  ),
}));
// The trail reads the computer's places; its path as text is all this needs.
vi.mock("@/client/components/folder-trail", () => ({
  FolderTrail: ({ path }: { path: string }) => <span>{path}</span>,
}));

it("names the service a folder still syncing is on its way from", async () => {
  renderWithProviders(
    <LostFolderPage
      autoReach
      lost={{
        cloudService: "icloud-drive",
        path: "C:\\Users\\windows-user\\iCloudDrive\\Instrument",
        reason: "syncing",
      }}
      onFind={() => undefined}
      onOpen={() => Promise.resolve()}
      onStartOver={() => undefined}
    />,
  );
  expect(await screen.findByText("Waiting for iCloud Drive")).toBeDefined();
});

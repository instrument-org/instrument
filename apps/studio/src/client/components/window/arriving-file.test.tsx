import { render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({}),
}));

import { ArrivingFile } from "./arriving-file";

const WAIT = {
  hostPath: "/Users/mac-user/Documents/plan.pdf",
  onTryAgain: () => undefined,
  percent: 80,
  service: "icloud-drive",
  size: 1000,
  stage: "downloading",
} as const;

it("keeps the download up, at its last progress, until the viewer has the file to show", async () => {
  const { rerender } = render(<ArrivingFile wait={WAIT}>{null}</ArrivingFile>);
  rerender(
    <ArrivingFile wait={{ ...WAIT, percent: undefined, size: undefined }}>
      {null}
    </ArrivingFile>,
  );
  expect(screen.getByText("800 bytes of 1 KB")).toBeTruthy();

  rerender(
    <ArrivingFile wait={undefined}>
      <span data-file-loading="quiet" />
    </ArrivingFile>,
  );
  expect(screen.getByText("Downloading from iCloud Drive")).toBeTruthy();

  rerender(
    <ArrivingFile wait={undefined}>
      <p>The plan</p>
    </ArrivingFile>,
  );
  await waitFor(() => {
    expect(screen.queryByText("Downloading from iCloud Drive")).toBeNull();
  });
});

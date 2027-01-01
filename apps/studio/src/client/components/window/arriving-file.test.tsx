import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({}),
}));

import { ArrivingFile, DOWNLOAD_WORDS_AFTER_MS } from "./arriving-file";

const WAIT = {
  hostPath: "/Users/mac-user/Documents/plan.pdf",
  onTryAgain: () => undefined,
  percent: 80,
  service: "icloud-drive",
  size: 1000,
  stage: "downloading",
} as const;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

async function pass(ms: number) {
  await act(() => vi.advanceTimersByTimeAsync(ms));
}

it("shows a download that ends within a second as one spinner, with no words or bar", async () => {
  const { rerender } = render(<ArrivingFile wait={WAIT}>{null}</ArrivingFile>);
  await pass(DOWNLOAD_WORDS_AFTER_MS - 1);
  rerender(
    <ArrivingFile wait={undefined}>
      <span data-file-loading="quiet" />
    </ArrivingFile>,
  );
  await pass(DOWNLOAD_WORDS_AFTER_MS);
  expect(screen.getByRole("status")).toBeTruthy();
  expect(screen.queryByText("Downloading from iCloud Drive")).toBeNull();
});

it("keeps the download up, at its last progress, until the viewer has the file to show", async () => {
  const { rerender } = render(<ArrivingFile wait={WAIT}>{null}</ArrivingFile>);
  await pass(DOWNLOAD_WORDS_AFTER_MS);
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
  await pass(0);
  expect(screen.queryByText("Downloading from iCloud Drive")).toBeNull();
});

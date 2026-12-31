import { SYNC_WAIT_MS } from "@/shared/icloud-file";
import { renderWithProviders } from "@/tests/render";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { LostFolderPage } from "./lost-folder";

const main = vi.hoisted(() => ({
  reachLost: vi.fn<() => Promise<unknown>>(),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    { workspaces: { reachLost: { call: main.reachLost } } },
    { query: () => null },
  ),
}));
// The trail reads the computer's places; its path as text is all this needs.
vi.mock("@/client/components/folder-trail", () => ({
  FolderTrail: ({ path }: { path: string }) => <span>{path}</span>,
}));

const SYNCING = {
  cloudService: "icloud-drive",
  path: "C:\\Users\\windows-user\\iCloudDrive\\Instrument",
  reason: "syncing",
} as const;

function renderPage() {
  const on = { open: vi.fn(() => Promise.resolve()), openAnyway: vi.fn() };
  renderWithProviders(
    <LostFolderPage
      autoReach
      lost={SYNCING}
      onFind={() => undefined}
      onOpen={on.open}
      onOpenAnyway={on.openAnyway}
      onStartOver={() => undefined}
    />,
  );
  return on;
}

const syncing = (isFolderHere: boolean) => ({
  isFolderHere,
  kind: "lost",
  reason: "syncing",
});

it("names the service a folder still syncing is on its way from, and opens it by itself once it is here", async () => {
  vi.useFakeTimers();
  try {
    main.reachLost.mockResolvedValueOnce(syncing(true));
    const on = renderPage();
    expect(screen.getByText("Waiting for iCloud Drive")).toBeDefined();
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(on.open).not.toHaveBeenCalled();
    main.reachLost.mockResolvedValue({ kind: "ready" });
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(on.open).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});

it("offers to open a folder still syncing anyway only once it is late and the folder itself is here", async () => {
  vi.useFakeTimers();
  try {
    const openAnyway = () =>
      screen.queryByRole("button", { name: "Open anyway" });
    main.reachLost.mockResolvedValue(syncing(false));
    renderPage();
    await act(() => vi.advanceTimersByTimeAsync(SYNC_WAIT_MS));
    expect(openAnyway()).toBeNull();
    cleanup();

    main.reachLost.mockResolvedValue(syncing(true));
    const on = renderPage();
    await act(() => vi.advanceTimersByTimeAsync(SYNC_WAIT_MS - 1));
    expect(openAnyway()).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(1));
    fireEvent.click(screen.getByRole("button", { name: "Open anyway" }));
    fireEvent.click(screen.getByRole("button", { name: "Keep waiting" }));
    expect(on.openAnyway).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Open anyway" }));
    // The dialog's own button: the page behind it is hidden from roles.
    fireEvent.click(screen.getByRole("button", { name: "Open anyway" }));
    expect(on.openAnyway).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});

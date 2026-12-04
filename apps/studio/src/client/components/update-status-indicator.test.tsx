import { renderWithProviders } from "@/tests/render";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { UpdateStatusIndicator } from "./update-status-indicator";

const live = vi.hoisted(() => ({
  instrument3: null as null | {
    downloadUrl: string;
    install: Record<string, unknown>;
    version: string;
  },
  status: { type: "not-available", notifyUser: false } as Record<
    string,
    unknown
  >,
  stuckBuild: null as null | Record<string, unknown>,
}));

const spies = vi.hoisted(() => ({
  cancelInstrument3: vi.fn(),
  claimInstrument3: vi.fn<() => Promise<boolean>>(),
  installInstrument3: vi.fn(),
  quitAndDownloadInstrument3: vi.fn(),
  openExternalLink: vi.fn(),
}));

vi.mock("@/client/hooks/use-open-external-link", () => ({
  useOpenExternalLink: () => spies.openExternalLink,
}));
vi.mock("@/client/components/window/app-tabs", () => ({
  useAppTabs: () => ({ open: vi.fn() }),
}));
vi.mock("@/client/components/use-install-update", () => ({
  showsAsRestarting: () => false,
  useInstallAsksForPassword: () => false,
  useInstallsUnattended: () => false,
  useInstallUpdate: () => ({ install: vi.fn(), restarting: false }),
}));
vi.mock("@/client/rpc/client", () => {
  const query = (name: keyof typeof live) => ({
    experimental_liveOptions: () => ({
      initialData: live[name],
      queryFn: () => new Promise(() => undefined),
      queryKey: [name],
    }),
  });
  return {
    rpcClient: {
      notices: {
        cancelInstrument3: { call: spies.cancelInstrument3 },
        claimInstrument3: { call: spies.claimInstrument3 },
        installInstrument3: { call: spies.installInstrument3 },
        quitAndDownloadInstrument3: {
          call: spies.quitAndDownloadInstrument3,
        },
        live: {
          instrument3: query("instrument3"),
          stuckBuild: query("stuckBuild"),
        },
      },
      preferences: {
        checkForUpdates: { mutationOptions: () => ({ mutationFn: vi.fn() }) },
      },
      releases: {
        notesFor: {
          queryOptions: () => ({
            enabled: false,
            queryFn: vi.fn(),
            queryKey: ["notes"],
          }),
        },
      },
      updates: { live: { status: query("status") } },
    },
  };
});

const RELEASE = {
  downloadUrl: "https://instrument.work/download",
  install: { type: "offered" },
  version: "3.0.1",
};

const STUCK = {
  action: { label: "Download", url: "https://instrument.work/download" },
  body: "A newer version came out 9 days ago.",
  id: "stuck-build-2.0.12",
  kind: "update",
  publishedAt: "2026-12-10T00:00:00.000Z",
  severity: "important",
  title: "Instrument hasn't been able to update",
};

beforeEach(() => {
  live.instrument3 = null;
  live.stuckBuild = null;
  live.status = { notifyUser: false, type: "not-available" };
  spies.cancelInstrument3.mockReset().mockResolvedValue(undefined);
  spies.claimInstrument3.mockReset();
  spies.installInstrument3.mockReset().mockResolvedValue(undefined);
  spies.quitAndDownloadInstrument3.mockReset().mockResolvedValue(undefined);
  spies.openExternalLink.mockReset();
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
});

it("shows nothing before 3.0 is out", () => {
  renderWithProviders(<UpdateStatusIndicator />);
  expect(screen.queryByRole("button")).toBeNull();
  expect(spies.claimInstrument3).not.toHaveBeenCalled();
});

it("offers 3.0 in place of Can't update", () => {
  live.instrument3 = RELEASE;
  live.stuckBuild = STUCK;
  spies.claimInstrument3.mockResolvedValue(false);
  renderWithProviders(<UpdateStatusIndicator />);
  expect(
    screen.getByRole("button", {
      name: "A new version of Instrument is available",
    }).textContent,
  ).toBe("Get the new Instrument");
});

it("leaves an update ready to install in front of 3.0", () => {
  live.instrument3 = RELEASE;
  live.status = {
    notifyUser: false,
    type: "downloaded",
    updateInfo: { version: "2.0.13" },
  };
  renderWithProviders(<UpdateStatusIndicator />);
  expect(screen.getByRole("button").textContent).toBe("Update");
});

it("opens the card by itself when the launch's turn is granted, and Install starts the install", async () => {
  live.instrument3 = RELEASE;
  spies.claimInstrument3.mockResolvedValue(true);
  renderWithProviders(<UpdateStatusIndicator />);

  const card = await screen.findByRole("dialog", {}, { timeout: 3000 });
  expect(card.textContent).toBe(
    "There’s a new version of InstrumentInstrument will download it, install it and restart. Your chats and projects stay as they are.Not nowInstall",
  );
  // The card leaves focus where the person was working.
  expect(card.contains(document.activeElement)).toBe(false);

  fireEvent.click(screen.getByRole("button", { name: "Install" }));
  expect(spies.installInstrument3).toHaveBeenCalledOnce();

  fireEvent.click(screen.getByRole("button", { name: "Not now" }));
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  expect(spies.claimInstrument3).toHaveBeenCalledOnce();
});

it.each([
  [
    "downloading",
    { total: 268_000_000, transferred: 142_000_000, type: "downloading" },
    "Downloading the new Instrument",
    "Downloading",
    "Downloading the new Instrument142 MB of 268 MBCancel",
  ],
  [
    "installing",
    { type: "installing" },
    "Installing the new Instrument",
    "Restarting",
    "Installing the new InstrumentInstrument will restart in a moment.",
  ],
  [
    "failed",
    { type: "failed" },
    "A new version of Instrument is available",
    "Get the new Instrument",
    "Couldn’t install the new InstrumentInstrument will quit and open the download page. Once it downloads, drag Instrument into Applications and click Replace.InstrumentInstrumentApplicationsQuit and download",
  ],
])("shows the install %s", async (_case, install, name, pill, card) => {
  live.instrument3 = { ...RELEASE, install };
  spies.claimInstrument3.mockResolvedValue(false);
  renderWithProviders(<UpdateStatusIndicator />);
  const button = screen.getByRole("button", { name });
  expect(button.textContent).toBe(pill);
  fireEvent.click(button);
  expect((await screen.findByRole("dialog")).textContent).toBe(card);
});

it("cancels the download", async () => {
  live.instrument3 = {
    ...RELEASE,
    install: { total: 100, transferred: 10, type: "downloading" },
  };
  spies.claimInstrument3.mockResolvedValue(false);
  renderWithProviders(<UpdateStatusIndicator />);
  fireEvent.click(screen.getByRole("button", { name: /Downloading/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
  expect(spies.cancelInstrument3).toHaveBeenCalledOnce();
});

it("quits and opens the download page when the install failed", async () => {
  live.instrument3 = { ...RELEASE, install: { type: "failed" } };
  spies.claimInstrument3.mockResolvedValue(false);
  renderWithProviders(<UpdateStatusIndicator />);
  fireEvent.click(screen.getByRole("button", { name: /new version/ }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Quit and download" }),
  );
  expect(spies.quitAndDownloadInstrument3).toHaveBeenCalledOnce();
  expect(spies.openExternalLink).not.toHaveBeenCalled();
});

it("stays shut when another window took the launch's turn", async () => {
  live.instrument3 = RELEASE;
  spies.claimInstrument3.mockResolvedValue(false);
  renderWithProviders(<UpdateStatusIndicator />);
  await waitFor(
    () => {
      expect(spies.claimInstrument3).toHaveBeenCalledOnce();
    },
    { timeout: 3000 },
  );
  await act(async () => {
    await Promise.resolve();
  });
  expect(screen.queryByRole("dialog")).toBeNull();
});

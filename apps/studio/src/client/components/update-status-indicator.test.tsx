import { renderWithProviders } from "@/tests/render";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { UpdateStatusIndicator } from "./update-status-indicator";

const live = vi.hoisted(() => ({
  instrument3: null as null | { downloadUrl: string; version: string },
  status: { type: "not-available", notifyUser: false } as Record<
    string,
    unknown
  >,
  stuckBuild: null as null | Record<string, unknown>,
}));

const spies = vi.hoisted(() => ({
  claimInstrument3: vi.fn<() => Promise<boolean>>(),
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
        claimInstrument3: { call: spies.claimInstrument3 },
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
  spies.claimInstrument3.mockReset();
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
    screen.getByRole("button", { name: "Instrument 3.0 is available" })
      .textContent,
  ).toBe("Get 3.0");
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

it("opens the card by itself when the launch's turn is granted, and keeps it open for the steps after Download", async () => {
  live.instrument3 = RELEASE;
  spies.claimInstrument3.mockResolvedValue(true);
  renderWithProviders(<UpdateStatusIndicator />);

  const card = await screen.findByRole("dialog", {}, { timeout: 3000 });
  expect(card.textContent).toBe(
    "Instrument 3.0 is availableThis version can’t update itself to 3.0, so download it and replace this one. Your chats, projects and settings stay. Your Mac may ask you again to allow notifications and access to folders.Open the downloaded file.Quit Instrument.Drag Instrument into Applications and click Replace.Open Instrument.If your Mac asks for your login password, enter it and click Always Allow.Not nowDownload",
  );
  // The card leaves focus where the person was working.
  expect(card.contains(document.activeElement)).toBe(false);

  fireEvent.click(screen.getByRole("button", { name: "Download" }));
  expect(spies.openExternalLink).toHaveBeenCalledExactlyOnceWith(
    "https://instrument.work/download",
  );
  expect(screen.queryByRole("dialog")).not.toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Not now" }));
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  expect(spies.claimInstrument3).toHaveBeenCalledOnce();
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

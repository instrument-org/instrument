import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen } from "@testing-library/react";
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
  claimInstrument3: vi.fn(),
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
  spies.claimInstrument3.mockReset();
  spies.installInstrument3.mockReset().mockResolvedValue(undefined);
  spies.quitAndDownloadInstrument3.mockReset().mockResolvedValue(undefined);
  spies.openExternalLink.mockReset();
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
});

it("shows nothing before 3.0 is out", () => {
  renderWithProviders(<UpdateStatusIndicator />);
  expect(screen.queryByRole("button")).toBeNull();
});

it("offers 3.0 as a normal update in place of Can't update", async () => {
  live.instrument3 = RELEASE;
  live.stuckBuild = STUCK;
  renderWithProviders(<UpdateStatusIndicator />);
  const pill = screen.getByRole("button", { name: "Update 3.0.1 ready" });
  expect(pill.textContent).toMatchInlineSnapshot(`"Update"`);
  fireEvent.pointerEnter(pill);
  await screen.findByRole(
    "button",
    { name: "Restart to update" },
    { timeout: 3000 },
  );
  expect(
    document.querySelector('[data-slot="hover-card-content"]')?.textContent,
  ).toMatchInlineSnapshot(
    `"Version 3.0.1 is readyWhat's newRestart to update"`,
  );
  expect(spies.claimInstrument3).not.toHaveBeenCalled();
});

it.each(["pill", "Restart to update"])(
  "installs 3.0 from the %s",
  async (target) => {
    live.instrument3 = RELEASE;
    renderWithProviders(<UpdateStatusIndicator />);
    const pill = screen.getByRole("button", { name: "Update 3.0.1 ready" });
    if (target === "pill") {
      fireEvent.click(pill);
    } else {
      fireEvent.pointerEnter(pill);
      fireEvent.click(
        await screen.findByRole("button", { name: target }, { timeout: 3000 }),
      );
    }
    expect(spies.installInstrument3).toHaveBeenCalledOnce();
  },
);

it("leaves an update ready to install in front of 3.0", () => {
  live.instrument3 = RELEASE;
  live.status = {
    notifyUser: false,
    type: "downloaded",
    updateInfo: { version: "2.0.13" },
  };
  renderWithProviders(<UpdateStatusIndicator />);
  expect(screen.getByRole("button").getAttribute("aria-label")).toBe(
    "Update 2.0.13 ready",
  );
});

it.each([
  [
    "downloading",
    { total: 268_000_000, transferred: 142_000_000, type: "downloading" },
    "Downloading update",
    "Updating",
  ],
  ["installing", { type: "installing" }, "Restarting to update", "Restarting"],
])("shows the install %s as an update does", (_case, install, name, pill) => {
  live.instrument3 = { ...RELEASE, install };
  renderWithProviders(<UpdateStatusIndicator />);
  expect(screen.getByRole("button", { name }).textContent).toBe(pill);
});

it("opens the fallback when the install failed, and quits to download", async () => {
  live.instrument3 = { ...RELEASE, install: { type: "failed" } };
  renderWithProviders(<UpdateStatusIndicator />);
  expect(
    screen.getByRole("button", { name: "Instrument can't update itself" })
      .textContent,
  ).toMatchInlineSnapshot(`"Can't update"`);
  const card = await screen.findByRole("dialog");
  expect(card.textContent).toMatchInlineSnapshot(
    `"Couldn’t install the new InstrumentInstrument will quit and open the download page. Once it downloads, drag Instrument into Applications and click Replace.InstrumentInstrumentApplicationsQuit and download"`,
  );
  // The card leaves focus where the person was working.
  expect(card.contains(document.activeElement)).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Quit and download" }));
  expect(spies.quitAndDownloadInstrument3).toHaveBeenCalledOnce();
  expect(spies.openExternalLink).not.toHaveBeenCalled();
});

it("leaves the fallback shut in a window behind another app", () => {
  live.instrument3 = { ...RELEASE, install: { type: "failed" } };
  vi.mocked(document.hasFocus).mockReturnValue(false);
  renderWithProviders(<UpdateStatusIndicator />);
  expect(screen.queryByRole("dialog")).toBeNull();
});

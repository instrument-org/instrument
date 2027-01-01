import { type Destination } from "@/client/components/instrument-folder-steps";
import { type LostFolder, type PageAfterSetup } from "@/shared/setup";
import { type CloudService } from "@instrument-org/workspace/client";
import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { FolderStep } from "./folder";

const DOCUMENTS = "/Users/sam/Documents/Instrument";
const HOME = "/Users/sam/Instrument";
const ICLOUD =
  "/Users/sam/Library/Mobile Documents/com~apple~CloudDocs/Instrument";

const main = vi.hoisted(() => ({
  checkPick: vi.fn<(input: { path: string }) => Promise<unknown>>(),
  iCloud: { kind: "on", path: "" } as
    | { kind: "documents-in-icloud" }
    | { kind: "off" }
    | { kind: "on"; path: string },
  lost: null as LostFolder | null,
  mayArrive: vi.fn<() => Promise<CloudService | null>>(),
  network: { status: "online" },
  page: null as null | PageAfterSetup,
  place:
    vi.fn<(input: { create?: boolean; path: string }) => Promise<unknown>>(),
}));

const query = (key: string, answer: () => unknown) => ({
  queryFn: () => Promise.resolve(answer()),
  queryKey: [key],
});

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    features: { openPrivacySettings: { call: () => Promise.resolve() } },
    setup: {
      live: {
        page: {
          experimental_liveOptions: () => query("page", () => main.page),
        },
      },
    },
    utils: { openExternalLink: { call: () => Promise.resolve() } },
    workspaces: {
      checkPick: {
        call: main.checkPick,
        // Looked at only on Continue, on a Mac.
        queryOptions: () => ({
          enabled: false,
          queryFn: () => new Promise(() => {}),
          queryKey: ["checkPick"],
        }),
      },
      iCloudDrive: { queryOptions: () => query("iCloud", () => main.iCloud) },
      offered: {
        queryOptions: () =>
          query("offered", () => ({ inDocuments: DOCUMENTS, inHome: HOME })),
      },
      mayArrive: { call: main.mayArrive },
      place: { call: main.place },
      reachLost: {
        call: () =>
          Promise.resolve({
            isFolderHere: true,
            kind: "lost",
            reason: "syncing",
          }),
      },
      summary: {
        queryOptions: () => query("summary", () => ({ chats: 3, items: 2 })),
      },
    },
  }),
}));
vi.mock("@/client/hooks/use-network-status", () => ({
  useNetworkStatus: () => main.network,
}));
// A first launch: no workspace yet, and none lost until main waits for one.
vi.mock("../use-setup-state", () => ({
  useSetupState: () => ({
    facts: { hasChats: false, hasWorkspace: false, lostFolder: main.lost },
  }),
}));
// The trail reads the computer's places; its path as text is all this needs.
vi.mock("@/client/components/folder-trail", () => ({
  FolderTrail: ({ path }: { path: string }) => <span>{path}</span>,
}));
vi.mock("@/client/components/terms-footer", () => ({
  TermsFooter: () => null,
}));

const folder = (
  path: string,
  verdict: Destination["verdict"] = { kind: "refused", reason: "missing" },
): { folder: Destination } => ({
  folder: { contents: "empty", path, verdict },
});

function renderWelcome() {
  renderWithProviders(
    <FolderStep
      hold={() => {}}
      isLast={false}
      isNewStepOnly={false}
      onContinue={() => {}}
      onFinish={() => {}}
      step="folder"
    />,
  );
}

async function renderStep() {
  renderWelcome();
  fireEvent.click(await screen.findByRole("button", { name: "Get started" }));
  await screen.findByText("Where do you want to place your Instrument folder?");
}

const pressContinue = () => {
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
};

// Setup's pages slide unless the system asks for less motion, which jsdom
// can't say.
Object.defineProperty(window, "matchMedia", {
  configurable: true,
  value: () => ({ matches: true }),
});

beforeEach(() => {
  main.iCloud = { kind: "on", path: ICLOUD };
  main.lost = null;
  main.network = { status: "online" };
  main.page = null;
  main.checkPick.mockReset();
  main.mayArrive.mockReset().mockResolvedValue(null);
  main.place.mockReset().mockResolvedValue({ kind: "relaunching" });
});

describe("FolderStep's first page", () => {
  it("shows the page that opens after setup, and starts setup as ever", async () => {
    main.page = { guide: { steps: 3 }, picture: null, title: "Repot a fern" };
    renderWelcome();
    await screen.findByText("Repot a fern");
    fireEvent.click(screen.getByRole("button", { name: "Get started" }));
    expect(
      await screen.findByText(
        "Where do you want to place your Instrument folder?",
      ),
    ).toBeDefined();
  });
});

describe("FolderStep's iCloud Drive choice", () => {
  it("starts on iCloud Drive and makes the folder there on Continue", async () => {
    main.checkPick.mockResolvedValue(folder(ICLOUD));
    await renderStep();
    expect(
      (await screen.findByRole("radio", { name: /iCloud Drive/ })).getAttribute(
        "aria-checked",
      ),
    ).toBe("true");
    expect(
      screen
        .getByRole("radio", { name: /This Mac/ })
        .getAttribute("aria-checked"),
    ).toBe("false");
    pressContinue();
    await waitFor(() => {
      expect(main.place).toHaveBeenCalledWith({ create: true, path: ICLOUD });
    });
    expect(main.checkPick).toHaveBeenCalledWith({ path: ICLOUD });
  });

  it("opens an Instrument folder another Mac made in iCloud Drive, rather than moving into it", async () => {
    main.checkPick.mockImplementation(({ path }) =>
      Promise.resolve(
        path === ICLOUD
          ? folder(ICLOUD, { kind: "workspace", name: "Instrument" })
          : folder(path),
      ),
    );
    await renderStep();
    await screen.findByRole("radio", { name: /iCloud Drive/ });
    pressContinue();
    await screen.findByText("You already have an Instrument folder here");
    expect(main.place).not.toHaveBeenCalled();
    pressContinue();
    await waitFor(() => {
      expect(main.place).toHaveBeenCalledWith({ create: false, path: ICLOUD });
    });
  });

  it("waits for one still syncing, and opens it anyway when asked", async () => {
    main.checkPick.mockResolvedValue(
      folder(ICLOUD, { kind: "workspace", name: "Instrument" }),
    );
    main.network = { status: "offline" };
    main.place.mockImplementation(() => {
      main.lost = { path: ICLOUD, reason: "syncing" };
      return Promise.resolve({ kind: "syncing" });
    });
    await renderStep();
    await screen.findByRole("radio", { name: /iCloud Drive/ });
    pressContinue();
    await screen.findByText("You already have an Instrument folder here");
    pressContinue();
    // Offline, so late at once.
    await screen.findByText("Your Instrument folder hasn’t synced yet");
    fireEvent.click(await screen.findByRole("button", { name: "Open anyway" }));
    await screen.findByText("Open before it finishes syncing?");
    fireEvent.click(screen.getByRole("button", { name: "Open anyway" }));
    await waitFor(() => {
      expect(main.place).toHaveBeenLastCalledWith({
        create: false,
        openAnyway: true,
        path: ICLOUD,
      });
    });
  });

  it.each([
    ["No, create a new folder", { create: true, path: ICLOUD }],
    ["Yes, wait for my folder", { create: false, path: ICLOUD, waits: true }],
  ])(
    "asks before making one where another computer's may be arriving: %s",
    async (answer, placed) => {
      main.checkPick.mockResolvedValue(folder(ICLOUD));
      main.mayArrive.mockResolvedValue("icloud-drive");
      await renderStep();
      await screen.findByRole("radio", { name: /iCloud Drive/ });
      pressContinue();
      const dialog = await screen.findByRole("alertdialog");
      // Return is neither answer.
      fireEvent.keyDown(dialog, { key: "Enter" });
      expect(main.place).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: answer }));
      await waitFor(() => {
        expect(main.place).toHaveBeenCalledExactlyOnceWith(placed);
      });
    },
  );

  it("leaves Documents chosen when macOS refuses iCloud Drive, and says how to allow it", async () => {
    main.checkPick.mockResolvedValue(folder(ICLOUD));
    main.place.mockResolvedValue({ kind: "refused", reason: "unwritable" });
    await renderStep();
    await screen.findByRole("radio", { name: /iCloud Drive/ });
    pressContinue();
    await screen.findByText(
      "Turn on iCloud Drive for Instrument in System Settings.",
    );
    expect(
      screen
        .getByRole("radio", { name: /iCloud Drive/ })
        .hasAttribute("disabled"),
    ).toBe(true);
    expect(
      screen
        .getByRole("radio", { name: /This Mac/ })
        .getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("offers System Settings with iCloud Drive off, and makes the folder in Documents", async () => {
    main.iCloud = { kind: "off" };
    main.checkPick.mockResolvedValue(folder(DOCUMENTS));
    await renderStep();
    expect(
      (await screen.findByRole("radio", { name: /iCloud Drive/ })).hasAttribute(
        "disabled",
      ),
    ).toBe(true);
    screen.getByRole("button", { name: "Open System Settings" });
    pressContinue();
    await waitFor(() => {
      expect(main.place).toHaveBeenCalledWith({
        create: true,
        path: DOCUMENTS,
      });
    });
  });

  it("offers no choice where iCloud already syncs Documents, and says the folder is in iCloud Drive", async () => {
    main.iCloud = { kind: "documents-in-icloud" };
    await renderStep();
    await screen.findByText(
      "In iCloud Drive, so you can use Instrument on your other Macs too.",
    );
    expect(screen.queryByRole("radio")).toBeNull();
    screen.getByText(DOCUMENTS);
  });
});

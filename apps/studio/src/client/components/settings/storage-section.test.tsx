import {
  type WindowContextValue,
  WindowContext,
} from "@/client/components/window/context";
import { folderHref } from "@/shared/computer-href";
import { Toaster } from "@/client/components/ui/toaster";
import { renderWithProviders } from "@/tests/render";
import { APP_NAME, HOME_FOLDERS } from "@instrument-org/shared";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { withResolvers } from "radashi";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StorageSection } from "./storage-section";

// Paths shorten against the home directory the dom setup pins on the preload
// bridge, `/Users/sam`.

const { calls, data } = vi.hoisted(() => ({
  calls: new Map<string, (input: unknown) => unknown>(),
  data: new Map<string, unknown>(),
}));

/**
 * Every route as a query whose data is `data`'s entry for it, and as a
 * call answered by `calls`' entry, so the section reads and asks what each
 * test sets.
 */
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      call: (route, input) => calls.get(route)?.(input) ?? null,
      mutate: () => null,
      query: (route) => data.get(route) ?? null,
    },
  ),
}));

const NOTES = "/Users/sam/Notes";
const TRASHED = "workspace.storage.workingFiles.events.trashed";

afterEach(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  calls.clear();
  data.clear();
  data.set("workspaces.folder", {
    inAppData: false,
    path: "/Users/sam/Instrument",
    pinned: false,
    suggested: "/Users/sam",
  });
  data.set("workspace.storage.invalidFolders.list", []);
  data.set("workspace.computer.places", { favorites: [], volumes: [] });
  calls.set("utils.showFolderPicker", () => ({ path: NOTES }));
  // Nothing goes to the Trash from another window.
  calls.set(TRASHED, () => new Promise(() => undefined));
});

async function pickNotes() {
  renderWithProviders(<StorageSection />);
  fireEvent.click(await screen.findByRole("button", { name: "Move…" }));
}

describe("Working files", () => {
  const files = (chatId: string, title: string) => ({
    bytes: 2048,
    chatId,
    files: 2,
    lastMessageAt: 0,
    path: `/Users/sam/.instrument/work/default/${chatId}`,
    title,
  });

  it("drops a chat whose files another window moved to the Trash", async () => {
    data.set("workspace.storage.workingFiles.list", [
      files("2026-10-01-roofer", "Roofer quotes"),
      files("2026-10-02-garden", "Garden plan"),
    ]);
    const other = withResolvers<{ chatId: string }>();
    calls.set(TRASHED, async function* () {
      yield await other.promise;
      await new Promise(() => undefined);
    });
    renderWithProviders(<StorageSection />);
    await screen.findByTitle("Roofer quotes");

    other.resolve({ chatId: "2026-10-01-roofer" });

    await waitFor(() => {
      expect(screen.queryByTitle("Roofer quotes")).toBeNull();
    });
    expect(screen.getByTitle("Garden plan")).toBeDefined();
  });

  it("leaves out a chat whose files went while the folders were being sized", async () => {
    const sized = withResolvers<unknown>();
    data.set("workspace.storage.workingFiles.list", sized.promise);
    const other = withResolvers<{ chatId: string }>();
    const heard = withResolvers<undefined>();
    calls.set(TRASHED, async function* () {
      yield await other.promise;
      heard.resolve(undefined);
      await new Promise(() => undefined);
    });
    renderWithProviders(<StorageSection />);
    await screen.findByText("Calculating sizes…");

    other.resolve({ chatId: "2026-10-01-roofer" });
    await heard.promise;
    sized.resolve([
      files("2026-10-01-roofer", "Roofer quotes"),
      files("2026-10-02-garden", "Garden plan"),
    ]);

    await screen.findByTitle("Garden plan");
    expect(screen.queryByTitle("Roofer quotes")).toBeNull();
  });

  it("counts files already gone as moved, with Undo for the ones it moved", async () => {
    data.set("workspace.storage.workingFiles.list", [
      files("2026-10-01-roofer", "Roofer quotes"),
      files("2026-10-02-garden", "Garden plan"),
    ]);
    calls.set("workspace.storage.workingFiles.trash", (input) =>
      (input as { chatId: string }).chatId === "2026-10-01-roofer"
        ? { moved: false, putBack: null }
        : { moved: true, putBack: "trashed-garden" },
    );
    const putBack = vi.fn(() => null);
    calls.set("workspace.storage.workingFiles.putBack", putBack);
    renderWithProviders(
      <>
        <StorageSection />
        <Toaster />
      </>,
    );
    await screen.findByTitle("Roofer quotes");
    for (const box of screen.getAllByRole("checkbox", {
      name: "Select this chat’s working files",
    })) {
      fireEvent.click(box);
    }
    fireEvent.click(
      screen.getByRole("button", { name: "Move files to Trash" }),
    );

    expect(
      await screen.findByText("Moved the working files to the Trash"),
    ).toBeDefined();
    expect(screen.queryByTitle("Roofer quotes")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => {
      expect(putBack.mock.calls).toEqual([
        [{ chatId: "2026-10-02-garden", putBack: "trashed-garden" }],
      ]);
    });
  });

  // Through the screen's own opener, which gives the next row's folder the
  // place of the last one's (`CLICK_PLACES.list`).
  it("opens a pressed row's folder where the page's plain clicks open", async () => {
    const path = "/Users/sam/.instrument/work/default/2026-10-01-roofer";
    data.set("workspace.storage.workingFiles.list", [
      {
        bytes: 2048,
        chatId: "2026-10-01-roofer",
        files: 2,
        lastMessageAt: 0,
        path,
        title: "Roofer quotes",
      },
    ]);
    const openScreen = vi.fn();
    const appWindow = {
      ask: vi.fn(),
      browser: null,
      openPage: vi.fn(),
      openPath: vi.fn(),
      openScreen,
    } satisfies WindowContextValue;
    renderWithProviders(
      <WindowContext value={appWindow}>
        <StorageSection />
      </WindowContext>,
    );
    fireEvent.click(await screen.findByTitle("Roofer quotes"));
    expect(openScreen.mock.calls).toEqual([[folderHref(path)]]);
  });
});

describe("InstrumentFolder", () => {
  it("asks before making a folder in a pick with other files, then moves into the one it makes", async () => {
    const move = vi.fn(() => ({ kind: "canceled" }));
    calls.set("workspaces.move", move);
    calls.set("workspaces.checkPick", () => ({
      folder: {
        contents: "new",
        path: `${NOTES}/Instrument`,
        verdict: { kind: "movable" },
      },
      itself: { contents: "files", path: NOTES, verdict: { kind: "movable" } },
    }));
    await pickNotes();

    expect(
      await screen.findByText("Make a folder for Instrument in “Notes”?"),
    ).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Make folder" }));

    expect(
      await screen.findByText("Move your Instrument folder?"),
    ).toBeDefined();
    expect(screen.getByLabelText("sam › Notes › Instrument")).toBeDefined();
    // A folder still to be made says nothing under its path.
    expect(screen.queryByText("Already contains some files")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Restart and move" }));
    await vi.waitFor(() => {
      expect(move).toHaveBeenCalledWith({
        create: true,
        path: `${NOTES}/Instrument`,
      });
    });
  });

  it("uses the pick as it is when the person doesn't make one", async () => {
    calls.set("workspaces.checkPick", () => ({
      folder: {
        contents: "new",
        path: `${NOTES}/Instrument`,
        verdict: { kind: "movable" },
      },
      itself: { contents: "files", path: NOTES, verdict: { kind: "movable" } },
    }));
    await pickNotes();

    fireEvent.click(
      await screen.findByRole("button", { name: "Don’t make one" }),
    );

    expect(await screen.findByLabelText("sam › Notes")).toBeDefined();
    expect(screen.getByText("Already contains some files")).toBeDefined();
  });

  it("says once that files in a folder named for the app are its own", async () => {
    calls.set("workspaces.checkPick", () => ({
      folder: {
        contents: "files",
        path: `${NOTES}/${HOME_FOLDERS.instrument}`,
        verdict: { kind: "movable" },
      },
    }));
    await pickNotes();

    const madeBy = `It has files ${APP_NAME} made for you before, and ${APP_NAME}’s new files will go in beside them.`;
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain(
      `“Notes” already has a folder named “${HOME_FOLDERS.instrument}”${madeBy}`,
    );
    expect(screen.getAllByText(madeBy)).toHaveLength(1);
    expect(dialog.textContent).not.toContain("other files");

    fireEvent.click(screen.getByRole("button", { name: "Use it anyway" }));
    expect(await screen.findByText(madeBy)).toBeDefined();
  });

  it("won't move into another Instrument folder, and says why", async () => {
    calls.set("workspaces.checkPick", () => ({
      folder: {
        contents: "files",
        path: `${NOTES}/Instrument`,
        verdict: { kind: "workspace", name: "Lab" },
      },
    }));
    await pickNotes();

    expect(
      await screen.findByText(
        "You can’t move one Instrument folder into another. Choose a different place for yours.",
      ),
    ).toBeDefined();
    expect(
      screen
        .getByRole("button", { name: "Restart and move" })
        .hasAttribute("disabled"),
    ).toBe(true);
  });
});

describe("FolderSync", () => {
  const SYNC = {
    arriving: ["chat-a", "chat-b"],
    arrivingTotal: 5,
    downloads: 4,
    failed: [],
    folderMissing: false,
    heldUp: false,
    lookedOnce: true,
    toSend: 0,
  };

  it("counts chats syncing on the folder's card, with what is downloading behind Details", async () => {
    data.set("workspaces.folder", {
      ...(data.get("workspaces.folder") as object),
      cloudService: "icloud-drive",
    });
    data.set("workspace.storage.live.recordsSync", SYNC);
    renderWithProviders(<StorageSection />);

    expect(await screen.findByText("Syncing chats · 3 of 5")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(await screen.findByText("Files in iCloud Drive")).toBeDefined();
    expect(screen.getByText("4 downloading")).toBeDefined();
  });

  it.each([
    { claims: true, platform: "darwin" as const },
    { claims: false, platform: "win32" as const },
  ])(
    "says everything is here only where a file still in the cloud can be told ($platform)",
    async ({ claims, platform }) => {
      vi.stubGlobal("electron", { process: { platform } });
      data.set("workspaces.folder", {
        ...(data.get("workspaces.folder") as object),
        cloudService: "icloud-drive",
      });
      data.set("workspace.storage.live.recordsSync", {
        ...SYNC,
        arriving: [],
        arrivingTotal: 0,
        downloads: 0,
      });
      renderWithProviders(<StorageSection />);

      fireEvent.click(await screen.findByRole("button", { name: "Details" }));
      expect(await screen.findByText("All sent")).toBeDefined();
      expect(
        ["Up to date", "All synced", "All here"].map(
          (claim) => screen.queryByText(claim) !== null,
        ),
      ).toEqual([claims, claims, claims]);
    },
  );
});

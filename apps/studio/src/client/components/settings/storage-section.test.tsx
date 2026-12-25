import { renderWithProviders } from "@/tests/render";
import { APP_NAME, HOME_FOLDERS } from "@instrument-org/shared";
import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  WindowContext,
  type WindowContextValue,
} from "@/client/components/window/context";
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
});

async function pickNotes() {
  renderWithProviders(<StorageSection />);
  fireEvent.click(await screen.findByRole("button", { name: "Move…" }));
}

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
});

describe("DeletedChatsSection", () => {
  const chatsDeleted = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      deletedAt: Date.now() - index * 3_600_000 - 60_000,
      id: `2026-12-03-jam-${index}`,
      title: `Jam ${index}`,
    }));
  const rows = () =>
    screen
      .getAllByRole("listitem")
      .map((row) => row.textContent)
      .filter((text) => text.includes("Jam"));

  it("lists the deleted chats with when each was deleted and its size, and puts one back", async () => {
    const putBack = vi.fn();
    calls.set("workspace.chats.putBack", putBack);
    data.set("workspace.chats.live.deleted", chatsDeleted(2));
    data.set("workspace.storage.deletedChats.size", { bytes: 2_400_000 });
    renderWithProviders(<StorageSection />);

    await screen.findAllByText("2.4 MB");
    expect(rows()).toMatchInlineSnapshot(`
      [
        "Jam 0Deleted 1 minute ago2.4 MBPut Back",
        "Jam 1Deleted 1 hour ago2.4 MBPut Back",
      ]
    `);
    fireEvent.click(screen.getAllByRole("button", { name: "Put Back" })[1]!);

    await vi.waitFor(() => {
      expect(putBack).toHaveBeenCalledWith({ id: "2026-12-03-jam-1" });
    });
  });

  it("opens a deleted chat to read", async () => {
    data.set("workspace.chats.live.deleted", chatsDeleted(1));
    const openScreen = vi.fn();
    renderWithProviders(
      // `as`: all of the window that opening a chat reads.
      <WindowContext value={{ openScreen } as unknown as WindowContextValue}>
        <StorageSection />
      </WindowContext>,
    );
    fireEvent.click(await screen.findByRole("button", { name: /Jam 0/ }));

    expect(openScreen.mock.calls[0]?.[0]).toBe("/chats/2026-12-03-jam-0");
  });

  it("shows the ones deleted last, then every one with a search", async () => {
    data.set("workspace.chats.live.deleted", chatsDeleted(11));
    renderWithProviders(<StorageSection />);

    await screen.findByText("3 more chats");
    expect(rows()).toHaveLength(8);
    fireEvent.click(screen.getByRole("button", { name: /Show all/ }));
    expect(rows()).toHaveLength(11);
    fireEvent.change(screen.getByPlaceholderText("Search deleted chats"), {
      target: { value: "jam 10" },
    });
    expect(rows()).toHaveLength(1);
  });

  it("says there are none, in the section's place", async () => {
    data.set("workspace.chats.live.deleted", []);
    renderWithProviders(<StorageSection />);

    expect(await screen.findByText("No deleted chats")).toBeDefined();
  });
});

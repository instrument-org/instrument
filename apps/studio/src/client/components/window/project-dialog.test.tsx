import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { ORPCError } from "@orpc/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  type EditedProject,
  ProjectDialog,
  type ProjectChoice,
} from "./project-dialog";

const { showFolderPicker, showInFolder } = vi.hoisted(() => ({
  showFolderPicker: vi.fn<() => Promise<{ path: string } | null>>(),
  showInFolder: vi.fn<(path: string) => Promise<void>>(),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    utils: { showFolderPicker: { call: showFolderPicker } },
    // A folder's path names the places the computer has.
    workspace: {
      computer: {
        iCloudApp: {
          queryOptions: () => ({
            queryFn: () => null,
            queryKey: ["iCloudApp"],
          }),
        },
        places: {
          queryOptions: () => ({
            queryFn: () => ({ pinned: [], volumes: [] }),
            queryKey: ["places"],
          }),
        },
      },
      storage: {
        location: {
          queryOptions: () => ({
            queryFn: () => ({
              outputFolder: "/Users/me/Instrument",
              rootDir: "/Users/me/Instrument",
            }),
            queryKey: ["storage-location"],
          }),
        },
      },
    },
  }),
}));
vi.mock(import("@/client/lib/show-in-files"), async (importOriginal) => ({
  ...(await importOriginal()),
  showInFolder,
  showInFolderLabel: () => "Show in Files",
}));
// The emoji picker's set and its decision-model results are out of reach here.
vi.mock("./emoji-set", () => ({ useEmojiSet: () => [] }));
// A folder's icon asks the computer what kind of place it is.
vi.mock("@/client/components/window/folder-mark", () => ({
  FolderMark: () => null,
}));
vi.mock("./emoji-suggestions", () => ({
  useEmojiSuggestions: () => ({ suggestions: [] }),
}));

const GARDEN = "/Users/me/Garden";

beforeEach(() => {
  showFolderPicker.mockReset();
  showFolderPicker.mockResolvedValue({ path: GARDEN });
  showInFolder.mockReset();
});

function nameField() {
  return screen.getByPlaceholderText("Project name");
}

/** A dialog changing `project`, with its handlers to read back. */
function editing(
  project: Partial<EditedProject>,
  onChange: (edits: Partial<ProjectChoice>) => Promise<unknown> = () =>
    Promise.resolve(),
) {
  const ways = {
    onChange: vi.fn(onChange),
    onDelete: vi.fn(),
    onInstructions: vi.fn(),
    onOpenChange: vi.fn(),
  };
  renderWithProviders(
    <ProjectDialog
      mode="edit"
      {...ways}
      open
      otherNames={[]}
      project={{ id: "prj_1", name: "Garden", ...project }}
    />,
  );
  return ways;
}

function making(otherNames: string[] = []) {
  const ways = {
    onCreate: vi.fn(() => Promise.resolve()),
    onOpenChange: vi.fn(),
  };
  renderWithProviders(
    <ProjectDialog mode="create" {...ways} open otherNames={otherNames} />,
  );
  return ways;
}

describe("ProjectDialog", () => {
  it("makes a project in a new folder in Projects/ by default", async () => {
    const { onCreate, onOpenChange } = making();

    fireEvent.change(nameField(), { target: { value: "Garden" } });
    expect(
      await screen.findByLabelText(
        "Users › me › Instrument › Projects › Garden",
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    expect(onCreate).toHaveBeenCalledOnce();
    expect(onCreate.mock.calls[0]).toEqual([
      expect.not.objectContaining({ folder: expect.anything() }),
    ]);
    expect(onCreate.mock.calls[0]).toMatchObject([
      { folders: [], name: "Garden" },
    ]);
    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
  });

  it("makes a project on a folder the person picks, named for it", async () => {
    const { onCreate } = making();

    fireEvent.click(screen.getByRole("button", { name: "Choose…" }));
    await screen.findByLabelText("Users › me › Garden");
    expect(nameField()).toHaveProperty("value", "Garden");
    expect(
      screen.getByRole("radio", { name: /Use an existing folder/ }),
    ).toHaveProperty("ariaChecked", "true");
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    expect(onCreate.mock.calls[0]).toMatchObject([
      { folder: GARDEN, folders: [], name: "Garden" },
    ]);
  });

  it("refuses a new project the name of one in use", () => {
    making(["Garden"]);

    fireEvent.change(nameField(), { target: { value: "garden" } });

    expect(
      screen.getByText("There is already a project called “Garden”"),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Create" }).hasAttribute("disabled"),
    ).toBe(true);
  });

  it("says a refused rename in the sheet and stays open", async () => {
    const { onChange, onOpenChange } = editing(
      { folder: "/Users/me/Instrument/Projects/Garden" },
      () =>
        Promise.reject(
          new ORPCError("BAD_REQUEST", {
            message: "Projects already has a folder called “Yard”",
          }),
        ),
    );

    fireEvent.change(nameField(), { target: { value: "Yard" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText("Projects already has a folder called “Yard”"),
    ).toBeTruthy();
    expect(onChange).toHaveBeenCalledWith({ name: "Yard" });
    expect(onOpenChange).not.toHaveBeenCalled();
    // Typing again clears what was said.
    fireEvent.change(nameField(), { target: { value: "Yards" } });
    expect(
      screen.queryByText("Projects already has a folder called “Yard”"),
    ).toBeNull();
  });

  it("adds and removes other folders, handing back only what changed", async () => {
    const { onChange } = editing({
      color: "#3b6ef6",
      emoji: "🌱",
      folder: "/Users/me/Instrument/Projects/Garden",
      folders: [{ path: "/Users/me/Seeds" }],
    });

    fireEvent.click(screen.getByRole("button", { name: "Remove Seeds" }));
    fireEvent.click(screen.getByRole("button", { name: "Add folder…" }));
    await screen.findByLabelText("Users › me › Garden");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith({ folders: [{ path: GARDEN }] });
    });
  });

  it("leaves a name changed elsewhere while it was open", async () => {
    const onChange = vi.fn(() => Promise.resolve());
    const dialog = (name: string) => (
      <ProjectDialog
        mode="edit"
        onChange={onChange}
        onDelete={vi.fn()}
        onInstructions={vi.fn()}
        onOpenChange={vi.fn()}
        open
        otherNames={[]}
        project={{ id: "prj_1", name }}
      />
    );
    const { rerender } = renderWithProviders(dialog("Garden"));
    rerender(dialog("Garden 2027"));

    fireEvent.click(screen.getByRole("button", { name: "Add folder…" }));
    await screen.findByLabelText("Users › me › Garden");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(onChange).toHaveBeenCalledWith({ folders: [{ path: GARDEN }] });
  });

  it("renames a project with no color of its own without giving it one", async () => {
    const { onChange } = editing({ name: "Garden" });

    fireEvent.change(nameField(), { target: { value: "Yard" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith({ name: "Yard" });
    });
  });

  it("locates a folder that is missing here", async () => {
    const { onChange } = editing({ folder: "/Users/me/Old", missing: true });

    expect(screen.getByText("Folder not found")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /instructions/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Locate…" }));
    await screen.findByRole("button", { name: "Show in Files" });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith({ folder: GARDEN });
    });
  });

  it("says where the folder was on another computer, and locates it here", async () => {
    const { onChange } = editing({
      hints: { folderName: "Reno", shownPath: "Dropbox/Reno" },
    });

    expect(screen.getByText("Not on this computer")).toBeTruthy();
    expect(screen.getByText("Was at ~/Dropbox/Reno")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Locate…" }));
    await screen.findByRole("button", { name: "Show in Files" });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith({ folder: GARDEN });
    });
  });

  it.each([
    ["Create instructions", undefined],
    ["Edit instructions", "/Users/me/Instrument/Projects/Garden/AGENTS.md"],
  ])(
    "offers %s for the folder's instructions file, closing the dialog",
    async (label, instructionsPath) => {
      const { onInstructions, onOpenChange } = editing({
        folder: "/Users/me/Instrument/Projects/Garden",
        ...(instructionsPath === undefined ? {} : { instructionsPath }),
      });

      fireEvent.click(screen.getByRole("button", { name: label }));

      await waitFor(() => {
        expect(onInstructions).toHaveBeenCalledOnce();
      });
      expect(onOpenChange).toHaveBeenCalledWith(false);
    },
  );

  it("opens the project's own folder in Files, closing the dialog", async () => {
    const { onOpenChange } = editing({
      folder: "/Users/me/Instrument/Projects/Garden",
    });

    fireEvent.click(screen.getByRole("button", { name: "Show in Files" }));

    await waitFor(() => {
      expect(showInFolder).toHaveBeenCalledWith(
        "/Users/me/Instrument/Projects/Garden",
        { kind: "folder" },
      );
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("asks before opening Files would discard a changed name", async () => {
    const { onOpenChange } = editing({
      folder: "/Users/me/Instrument/Projects/Garden",
    });

    fireEvent.change(nameField(), { target: { value: "Greenhouse" } });
    fireEvent.click(screen.getByRole("button", { name: "Show in Files" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Keep editing" }),
    );
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(showInFolder).not.toHaveBeenCalled();
    expect(nameField()).toMatchObject({ value: "Greenhouse" });
  });

  it("hands Delete project… on to the delete sheet and closes the details", () => {
    const { onDelete, onOpenChange } = editing({});

    fireEvent.click(screen.getByRole("button", { name: "Delete project…" }));

    expect(onDelete).toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("swaps a project's emoji for an icon, keeping its color", async () => {
    const { onChange } = editing({
      color: "#3b6ef6",
      emoji: "📚",
      name: "Reading",
    });

    fireEvent.click(screen.getByRole("button", { name: "Choose a mark" }));
    fireEvent.mouseDown(await screen.findByRole("tab", { name: "Icon" }));
    const suggested = await screen.findByRole("region", {
      name: "Suggested for “Reading”",
    });
    fireEvent.click(within(suggested).getByRole("button", { name: "books" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(onChange).toHaveBeenCalledWith({ emoji: "", icon: "books" });
  });
});

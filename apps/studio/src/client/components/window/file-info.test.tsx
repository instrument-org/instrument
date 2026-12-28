import { renderWithProviders } from "@/tests/render";
import { act, fireEvent, screen } from "@testing-library/react";
import { useEffect, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { commandTarget } from "@/client/lib/keyboard-place";

import { type FileInfoItem, useFileInfo } from "./file-info";

const { isActive, openScreen, unusedEscape } = vi.hoisted(() => ({
  isActive: { current: true },
  openScreen: vi.fn(),
  unusedEscape: new Set<() => boolean>(),
}));

vi.mock("@/client/lib/browser-pool", () => ({
  onUnusedEscape: (handler: () => boolean) => {
    unusedEscape.add(handler);
    return () => {
      unusedEscape.delete(handler);
    };
  },
}));

vi.mock("@/client/hooks/use-active-tab", () => ({
  useIsActiveTab: () => isActive.current,
}));
vi.mock("@/client/hooks/use-watched-file-url", () => ({
  useWatchedFileUrl: (hostPath: string | undefined) =>
    hostPath === undefined ? undefined : `file-channel://${hostPath}`,
}));
vi.mock("@/client/hooks/use-file-open-control", () => ({
  useFileOpenControl: () => ({
    appName: "Finder",
    open: () => {},
    openLabel: "Open in Finder",
  }),
}));
vi.mock("@/client/components/open-target-icon", () => ({
  OpenTargetIcon: () => null,
}));
vi.mock("@/client/components/folder-trail", () => ({
  FolderTrail: ({ path }: { path: string }) => <span>{path}</span>,
}));
vi.mock("@/client/hooks/use-files-handed-over", () => ({
  useFilesHandedOver: () => [
    { chatId: "seed-order", hostPath: "/work/sheet.csv", repliedAt: 2 },
    { chatId: "deleted", hostPath: "/work/sheet.csv", repliedAt: 1 },
  ],
}));
vi.mock("./chat-list-query", () => ({
  chatListOptions: () => ({
    queryFn: () => [
      { id: "seed-order", title: "Seed order" },
      { id: "bird-list", title: "Bird list" },
    ],
    queryKey: ["chats"],
  }),
}));
vi.mock("./context", () => ({ useWindow: () => ({ openScreen }) }));
vi.mock("@/client/lib/live-computer-folder", () => ({
  computerFolderOptions: (input: unknown) => ({
    enabled: false,
    queryFn: () => null,
    queryKey: ["stub", input],
  }),
}));
vi.mock("@/client/rpc/client", async () => {
  const procedure = {
    queryOptions: ({ input }: { input: unknown }) => ({
      enabled: false,
      queryFn: () => null,
      queryKey: ["stub", input],
    }),
  };
  return {
    rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
      files: {
        folderSize: procedure,
        // The head of every picture here says 1600 by 900.
        pictureSize: {
          queryOptions: ({ input }: { input: unknown }) => ({
            enabled: typeof input === "object",
            queryFn: () => ({ height: 900, width: 1600 }),
            queryKey: ["pictureSize", input],
          }),
        },
        probeMedia: procedure,
      },
      workspace: { computer: { list: procedure, titles: procedure } },
    }),
  };
});

const note: FileInfoItem = {
  hostPath: "/work/note.md",
  kind: "file",
  kindLabel: "Markdown Document",
  modifiedAt: "2026-11-03T15:16:00.000Z",
  name: "note.md",
  size: 40_218,
};
const sheet: FileInfoItem = {
  ...note,
  hostPath: "/work/sheet.csv",
  kindLabel: "CSV Document",
  name: "sheet.csv",
  size: 4096,
};

function Screen({
  file,
  folder,
  selection,
}: {
  file?: string;
  folder?: string;
  selection: FileInfoItem[];
}) {
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const info = useFileInfo({ belowRow: true, element, file, folder });
  const { onInfoSelection } = info.props;
  useEffect(() => {
    onInfoSelection(selection);
  }, [onInfoSelection, selection]);
  return (
    <div ref={setElement}>
      <input aria-label="Name" />
      <button onClick={info.openOnFile} type="button">
        File's menu
      </button>
      {info.card}
    </div>
  );
}

const card = () => screen.queryByRole("complementary", { name: "Info" });
const press = () => {
  act(() => {
    commandTarget("fileInfo")?.fileInfo?.();
  });
};

describe("the info card", () => {
  beforeEach(() => {
    isActive.current = true;
  });

  it("opens over what is selected, and the same key puts it away", () => {
    renderWithProviders(<Screen selection={[note]} />);
    expect(card()).toBeNull();
    press();
    expect(card()?.textContent).toContain("note.md");
    expect(card()?.textContent).toContain("40,218 bytes");
    press();
    expect(card()).toBeNull();
  });

  it("does not take the keyboard, and follows the selection", () => {
    const { rerender } = renderWithProviders(<Screen selection={[note]} />);
    const before = document.activeElement;
    press();
    expect(document.activeElement).toBe(before);
    rerender(<Screen selection={[sheet]} />);
    expect(card()?.textContent).toContain("sheet.csv");
    expect(card()?.textContent).not.toContain("note.md");
  });

  it("names the chats that handed the file over, each opening that chat", async () => {
    const { rerender } = renderWithProviders(<Screen selection={[sheet]} />);
    press();
    fireEvent.click(await screen.findByRole("button", { name: "Seed order" }));
    expect(openScreen).toHaveBeenCalledWith("/chats/seed-order");
    expect(card()?.textContent).not.toContain("Bird list");
    rerender(<Screen selection={[note]} />);
    expect(card()?.textContent).not.toContain("Seed order");
  });

  it("stays shut with nothing selected", () => {
    renderWithProviders(<Screen selection={[]} />);
    press();
    expect(card()).toBeNull();
  });

  it("leaves the key to a field being typed in", () => {
    renderWithProviders(<Screen selection={[note]} />);
    screen.getByRole("textbox", { name: "Name" }).focus();
    press();
    expect(card()).toBeNull();
  });

  it("answers only in the tab up", () => {
    isActive.current = false;
    renderWithProviders(<Screen selection={[note]} />);
    press();
    expect(card()).toBeNull();
  });

  it("goes on Esc, unless something nearer already used it", () => {
    renderWithProviders(<Screen selection={[note]} />);
    press();
    const used = (event: KeyboardEvent) => {
      event.preventDefault();
    };
    document.body.addEventListener("keydown", used);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(card()).not.toBeNull();
    document.body.removeEventListener("keydown", used);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(card()).toBeNull();
  });

  it("goes on an Esc the page behind it had no use for, and is offered none once gone", () => {
    renderWithProviders(<Screen selection={[note]} />);
    expect(unusedEscape.size).toBe(0);
    press();
    act(() => {
      expect([...unusedEscape].map((offer) => offer())).toEqual([true]);
    });
    expect(card()).toBeNull();
    expect(unusedEscape.size).toBe(0);
  });

  it("is about the open file from its own menu, until the selection moves", () => {
    const folder: FileInfoItem = {
      hostPath: "/work/ai-spend",
      kind: "folder",
      kindLabel: "Folder",
      name: "ai-spend",
    };
    const { rerender } = renderWithProviders(
      <Screen file="/work/note.md" selection={[folder]} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "File's menu" }));
    expect(card()?.textContent).toContain("note.md");
    rerender(<Screen file="/work/note.md" selection={[sheet]} />);
    expect(card()?.textContent).toContain("sheet.csv");
  });

  it("is about the folder on screen with nothing open or selected, as the Finder's is", () => {
    const { rerender } = renderWithProviders(
      <Screen folder="/work/Taxes" selection={[]} />,
    );
    press();
    expect(card()?.textContent).toContain("Taxes");
    expect(card()?.textContent).toContain("Folder");
    rerender(<Screen folder="/work/Taxes" selection={[note]} />);
    expect(card()?.textContent).toContain("note.md");
  });

  it("is about the open file with nothing selected", () => {
    renderWithProviders(<Screen file="/work/note.md" selection={[]} />);
    press();
    expect(card()?.textContent).toContain("note.md");
  });

  it("asks before reading a folder macOS guards, unless asked for by name", () => {
    const guarded: FileInfoItem = {
      hostPath: `${window.api.homeDir}/Documents`,
      kind: "folder",
      kindLabel: "Folder",
      name: "Documents",
    };
    const { rerender } = renderWithProviders(<Screen selection={[note]} />);
    press();
    rerender(<Screen selection={[guarded]} />);
    expect(screen.queryByRole("button", { name: "Calculate" })).not.toBeNull();
    press();
    press();
    expect(screen.queryByRole("button", { name: "Calculate" })).toBeNull();
  });

  it("leaves out a creation date the system does not keep", () => {
    renderWithProviders(
      <Screen
        selection={[{ ...note, createdAt: "1970-01-01T00:00:00.000Z" }]}
      />,
    );
    press();
    expect(card()?.textContent).not.toContain("Created");
  });

  it("does not say an app opens in the file manager", () => {
    const app: FileInfoItem = {
      hostPath: "/work/Tool.app",
      isPackage: true,
      kind: "file",
      kindLabel: "Application",
      name: "Tool.app",
    };
    renderWithProviders(<Screen selection={[app]} />);
    press();
    expect(card()?.textContent).toContain("Size");
    expect(card()?.textContent).not.toContain("Opens with");
  });

  it("does not add up what has no size as nothing", () => {
    const app: FileInfoItem = {
      hostPath: "/work/Tool.app",
      isPackage: true,
      kind: "file",
      kindLabel: "Application",
      name: "Tool.app",
    };
    renderWithProviders(
      <Screen selection={[app, { ...app, hostPath: "/work/Other.app" }]} />,
    );
    press();
    expect(card()?.textContent).not.toContain("0 bytes");
  });

  it("adds up several, and counts folders apart", () => {
    const folder: FileInfoItem = {
      hostPath: "/work/ai-spend",
      kind: "folder",
      kindLabel: "Folder",
      name: "ai-spend",
    };
    renderWithProviders(<Screen selection={[note, sheet, folder]} />);
    press();
    expect(card()?.textContent).toContain("3 items");
    expect(card()?.textContent).toContain(", plus 1 folder");
    expect(card()?.textContent).toContain(
      "1 Markdown Document, 1 CSV Document, 1 Folder",
    );
  });

  it("opens only on the side of a split with the keyboard", () => {
    renderWithProviders(
      <div data-app-tab-active>
        <div data-group-side="0">
          <Screen selection={[note]} />
        </div>
        <div data-group-side="1" data-keyboard>
          <Screen selection={[sheet]} />
        </div>
      </div>,
    );
    press();
    expect(
      screen
        .getAllByRole("complementary", { name: "Info" })
        .map((each) => each.textContent?.includes("sheet.csv") ?? false),
    ).toEqual([true]);
  });

  it("gives a picture's size from its file's head, without loading it", async () => {
    const decoded = vi.fn();
    vi.stubGlobal(
      "Image",
      class {
        set src(value: string) {
          decoded(value);
        }
      },
    );
    renderWithProviders(
      <Screen
        selection={[
          {
            ...note,
            hostPath: "/work/view.png",
            kindLabel: "PNG image",
            name: "view.png",
          },
        ]}
      />,
    );
    press();
    expect(await screen.findByText("1600 × 900")).toBeTruthy();
    expect(decoded).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

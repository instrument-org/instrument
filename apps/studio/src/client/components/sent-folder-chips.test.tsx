import { renderWithProviders } from "@/tests/render";
import { type SessionMessageDataPart } from "@instrument-org/workspace/client";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { FileOpenContext } from "./file-open-context";
import { SentFolderChips } from "./sent-folder-chips";
import { type OpenAsk } from "./window/open-ask";

const { openPath } = vi.hoisted(() => ({
  openPath: vi.fn(() => Promise.resolve()),
}));
vi.mock("@/client/hooks/use-open-external-link", () => ({
  useOpenExternalLink: () => vi.fn(),
}));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    utils: { openPath: { call: openPath } },
  }),
}));

function folder(path: string): SessionMessageDataPart.SentFolderDataPart {
  return { path };
}

describe("SentFolderChips", () => {
  it("names a folder by its own name", () => {
    renderWithProviders(
      <SentFolderChips folders={[folder("/Users/sam/Downloads")]} />,
    );

    expect(screen.getByRole("button").textContent).toBe("Downloads");
  });

  it("opens the folder where the surface opens files", () => {
    const openFile = vi.fn<(path: string, options?: OpenAsk) => void>();
    renderWithProviders(
      <FileOpenContext value={openFile}>
        <SentFolderChips folders={[folder("/Users/sam/Downloads")]} />
      </FileOpenContext>,
    );

    fireEvent.click(screen.getByRole("button"));

    expect(openFile.mock.calls).toMatchInlineSnapshot(`
      [
        [
          "/Users/sam/Downloads/",
          {},
        ],
      ]
    `);
  });

  it("opens the folder on a middle click", () => {
    const openFile = vi.fn<(path: string, options?: OpenAsk) => void>();
    renderWithProviders(
      <FileOpenContext value={openFile}>
        <SentFolderChips folders={[folder("/Users/sam/Downloads")]} />
      </FileOpenContext>,
    );

    fireEvent(
      screen.getByRole("button"),
      new MouseEvent("auxclick", { bubbles: true, button: 1 }),
    );

    // With no window of tabs around it, the surface's own place.
    expect(openFile.mock.calls.map(([path]) => path)).toEqual([
      "/Users/sam/Downloads/",
    ]);
  });

  it("opens the folder in the file manager on an Option-click", async () => {
    const openFile = vi.fn<(path: string, options?: OpenAsk) => void>();
    renderWithProviders(
      <FileOpenContext value={openFile}>
        <SentFolderChips folders={[folder("/Users/sam/Downloads")]} />
      </FileOpenContext>,
    );

    fireEvent.click(screen.getByRole("button"), { altKey: true });

    await waitFor(() => {
      expect(openPath).toHaveBeenCalledWith({
        filepath: "/Users/sam/Downloads",
      });
    });
    expect(openFile).not.toHaveBeenCalled();
  });
});

import { FileOpenContext } from "@/client/components/file-open-context";
import {
  type WindowContextValue,
  WindowContext,
} from "@/client/components/window/context";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { MiddleOrOptionClickOpens } from "./middle-or-option-click-opens";

// Nothing here opens a link or asks the main process.
vi.mock("@/client/hooks/use-open-external-link", () => ({
  useOpenExternalLink: () => () => undefined,
}));
const { openOnComputer } = vi.hoisted(() => ({
  openOnComputer: vi.fn(() => Promise.resolve()),
}));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    utils: { openPath: { call: openOnComputer } },
    workspace: {
      chats: {
        files: {
          hostPaths: {
            call: ({ filePaths }: { filePaths: string[] }) =>
              Promise.resolve(
                Object.fromEntries(
                  filePaths.map((path) => [path, `/Users/sam/${path}`]),
                ),
              ),
          },
        },
      },
    },
  }),
}));

const chatId = ChatIdSchema.parse("2026-12-10-middle-click");

describe("MiddleOrOptionClickOpens", () => {
  it("opens a card's file in its own app on an Option-click, and the card's own open on a plain click", async () => {
    const openCard = vi.fn();
    renderWithProviders(
      <MiddleOrOptionClickOpens
        target={{ chatId, kind: "path", path: "work/report.md" }}
      >
        <button onClick={openCard} type="button">
          Open report.md
        </button>
      </MiddleOrOptionClickOpens>,
    );
    const card = screen.getByRole("button", { name: "Open report.md" });
    fireEvent.click(card, { altKey: true });
    expect(openCard).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(openOnComputer).toHaveBeenCalledWith({
        filepath: "/Users/sam/work/report.md",
      });
    });
    fireEvent.click(card, { altKey: true, metaKey: true });
    fireEvent.click(card);
    expect(openCard).toHaveBeenCalledTimes(2);
    expect(openOnComputer).toHaveBeenCalledTimes(1);
  });

  it("opens a card's file in a tab behind on a middle click anywhere on the card, and nothing on another button", () => {
    const openPath = vi.fn();
    const appWindow = {
      ask: vi.fn(),
      browser: null,
      chatId,
      openPage: vi.fn(),
      openPath: vi.fn(),
      openScreen: vi.fn(),
    } satisfies WindowContextValue;
    renderWithProviders(
      <WindowContext value={appWindow}>
        <FileOpenContext value={openPath}>
          <MiddleOrOptionClickOpens
            target={{ chatId, kind: "path", path: "work/report.md" }}
          >
            <button type="button">Open report.md</button>
          </MiddleOrOptionClickOpens>
        </FileOpenContext>
      </WindowContext>,
    );
    const card = screen.getByRole("button", { name: "Open report.md" });
    fireEvent(card, new MouseEvent("auxclick", { bubbles: true, button: 2 }));
    expect(openPath).not.toHaveBeenCalled();
    fireEvent(card, new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    expect(openPath).toHaveBeenCalledWith(
      "work/report.md",
      expect.objectContaining({ gesture: "background" }),
    );
  });
});

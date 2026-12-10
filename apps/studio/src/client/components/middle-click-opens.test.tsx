import { FileOpenContext } from "@/client/components/file-open-context";
import {
  type WindowContextValue,
  WindowContext,
} from "@/client/components/window/context";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { MiddleClickOpens } from "./middle-click-opens";

// Nothing here opens a link or asks the main process.
vi.mock("@/client/hooks/use-open-external-link", () => ({
  useOpenExternalLink: () => () => undefined,
}));
vi.mock("@/client/rpc/client", () => ({ rpcClient: {} }));

const chatId = ChatIdSchema.parse("2026-12-10-middle-click");

describe("MiddleClickOpens", () => {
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
          <MiddleClickOpens
            target={{ chatId, kind: "path", path: "work/report.md" }}
          >
            <button type="button">Open report.md</button>
          </MiddleClickOpens>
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

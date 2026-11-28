import { renderWithProviders } from "@/tests/render";
import {
  ChatIdSchema,
  RelativePathSchema,
} from "@instrument-org/workspace/client";
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { PickedFilesLine } from "./picked-files-line";

const { showChatFile } = vi.hoisted(() => ({ showChatFile: vi.fn() }));

vi.mock("@/client/hooks/use-show-chat-file", () => ({
  useShowChatFile: () => showChatFile,
}));
vi.mock("@/client/lib/computer-file-url", () => ({
  getComputerFileUrl: ({ hostPath }: { hostPath: string }) =>
    `instrument://computer${hostPath}`,
}));
// Each file where the chat keeps it on this computer.
vi.mock("./transcript-data", () => ({
  useTranscriptHostPaths: (paths: string[]) =>
    Object.fromEntries(
      paths.map((each) => [each, `/Users/someone/chat/${each}`]),
    ),
}));

const chatId = ChatIdSchema.parse("test-chat");

function file(filename: string, mimeType: string) {
  return {
    filename,
    filePath: RelativePathSchema.parse(`attachments/${filename}`),
    mimeType,
    modifiedAt: 0,
    size: 3,
  };
}

describe("the line files chosen on a card leave", () => {
  it("says how many files were added and names each", () => {
    renderWithProviders(
      <PickedFilesLine
        chatId={chatId}
        files={[
          file("Price sheet 2025.xlsx", "application/vnd.ms-excel"),
          file("Price sheet 2024.xlsx", "application/vnd.ms-excel"),
        ]}
        picked={{ ask: "pick-0", card: "pick", of: "files" }}
      />,
    );

    expect(screen.getByText("You added 2 files")).toBeDefined();
    fireEvent.click(
      screen.getByRole("button", { name: "Price sheet 2024.xlsx" }),
    );
    expect(showChatFile).toHaveBeenCalledWith(
      "attachments/Price sheet 2024.xlsx",
    );
  });

  it("draws photos as thumbnails", () => {
    renderWithProviders(
      <PickedFilesLine
        chatId={chatId}
        files={[file("Receipt.jpg", "image/jpeg")]}
        picked={{ ask: "pick-0", card: "pick", of: "photos" }}
      />,
    );

    expect(screen.getByText("You added 1 photo")).toBeDefined();
    const thumbnail = screen.getByRole("button", { name: "Receipt.jpg" });
    expect(thumbnail.querySelector("img")).not.toBeNull();
  });
});

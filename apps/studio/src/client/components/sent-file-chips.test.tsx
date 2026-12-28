import { useChatPictures } from "@/client/lib/chat-pictures";
import { renderWithProviders } from "@/tests/render";
import {
  AbsolutePathSchema,
  ChatIdSchema,
} from "@instrument-org/workspace/client";
import { screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { SentFileChips } from "./sent-file-chips";
import { GroupTabContext } from "./window/group-tab";

vi.mock("./transcript/transcript-data", () => ({
  useTranscriptHostPaths: (paths: string[]) =>
    Object.fromEntries(paths.map((path) => [path, path])),
}));

const chatId = ChatIdSchema.parse("2026-01-02-garden-photos-ab12");

function Pictures() {
  return <p data-testid="pictures">{useChatPictures(chatId).join(" ")}</p>;
}

it("puts a sent message's pictures, and not its other files, among the chat's", () => {
  const file = (name: string, mimeType: string) => ({
    filename: name,
    filePath: AbsolutePathSchema.parse(`/w/${name}`),
    mimeType,
    modifiedAt: 1,
    size: 1,
  });
  renderWithProviders(
    <GroupTabContext
      value={{
        close: () => {},
        id: "tab_chat",
        isShown: true,
        showPage: () => {},
        step: () => undefined,
        versionsOf: chatId,
      }}
    >
      <SentFileChips
        chatId={chatId}
        files={[
          file("fence.png", "image/png"),
          file("plan.pdf", "application/pdf"),
          file("roses.jpg", "image/jpeg"),
        ]}
      />
      <Pictures />
    </GroupTabContext>,
  );
  expect(screen.getByTestId("pictures").textContent).toBe(
    "/w/fence.png /w/roses.jpg",
  );
});

import { useChatPictures } from "@/client/lib/chat-pictures";
import { renderWithProviders } from "@/tests/render";
import {
  AbsolutePathSchema,
  ChatIdSchema,
} from "@instrument-org/workspace/client";
import { screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { SendingFilesContext, SentFileChips } from "./sent-file-chips";
import { GroupTabContext } from "./window/group-tab";

/** The files the chat has not answered for yet. */
const unanswered = new Set<string>();
vi.mock("./transcript/transcript-data", () => ({
  useTranscriptHostPaths: (paths: string[]) =>
    Object.fromEntries(
      paths.filter((path) => !unanswered.has(path)).map((path) => [path, path]),
    ),
}));

const chatId = ChatIdSchema.parse("2026-01-02-garden-photos-ab12");

function Pictures() {
  return <p data-testid="pictures">{useChatPictures(chatId).join(" ")}</p>;
}

const file = (name: string, mimeType: string, folder = "/w") => ({
  filename: name,
  filePath: AbsolutePathSchema.parse(`${folder}/${name}`),
  mimeType,
  modifiedAt: 1,
  size: 1,
});

it("keeps the box's picture on a sent file while its message is stored", () => {
  const url = "data:image/png;base64,AAAA";
  const sent = (
    folder: string,
    sending = new Map<string, { url: string }>(),
  ) => (
    <SendingFilesContext value={sending}>
      <SentFileChips
        chatId={chatId}
        files={[file("fence.png", "image/png", folder)]}
      />
    </SendingFilesContext>
  );
  const { rerender } = renderWithProviders(
    sent("/box", new Map([["/box/fence.png", { url }]])),
  );
  const picture = screen.getByRole("img", { name: "fence.png" });
  expect(picture.getAttribute("src")).toBe(url);
  unanswered.add("/chat/fence.png");
  rerender(sent("/chat"));
  expect(screen.getByRole("img", { name: "fence.png" })).toBe(picture);
  expect(picture.getAttribute("src")).toBe(url);
});

it("puts a sent message's pictures, and not its other files, among the chat's", () => {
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

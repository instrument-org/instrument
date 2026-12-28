import { renderWithProviders } from "@/tests/render";
import { type DraftsBridge } from "@/shared/drafts";
import {
  ChatIdSchema,
  StoreId,
  type TurnOpener,
} from "@instrument-org/workspace/client";
import { act, fireEvent, screen } from "@testing-library/react";
import { type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";

import { type FileToCopy } from "../prompt-input";
import { EditMessageBox } from "./edit-message-box";

const { stage } = vi.hoisted(() => ({
  stage: vi.fn<DraftsBridge["stage"]>(),
}));

vi.mock("@/client/drafts/store", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  stageIntoDraft: stage,
}));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));

const VIDEO: FileToCopy = {
  id: "i1",
  mimeType: "video/quicktime",
  name: "clip.mov",
  size: 2,
  source: { from: "/Users/sam/Library/Messages/Attachments/ab/clip.mov" },
  type: "file",
};
const COPY = { path: "/tmp/i1/clip.mov", size: 2 };

// The box is a whole composer; this one is given the video and sent at once.
vi.mock("../prompt-input", () => ({
  PromptInput: ({
    besidePlus,
    onItemsChange,
    onSubmit,
  }: {
    besidePlus: ReactNode;
    onItemsChange: (items: FileToCopy[]) => void;
    onSubmit: (sending: { files: FileToCopy[]; prompt: string }) => void;
  }) => (
    <>
      {besidePlus}
      <button
        onClick={() => {
          onItemsChange([VIDEO]);
          onSubmit({ files: [VIDEO], prompt: "Plan the bake sale" });
        }}
        type="button"
      >
        Send
      </button>
    </>
  ),
}));

const onCancel = vi.fn();
const onSend = vi.fn();
let land: () => Promise<void>;

beforeEach(() => {
  stage.mockReturnValue(
    new Promise((resolve) => {
      land = () =>
        act(async () => {
          resolve(COPY);
          // A turn of the loop, by when all that waited on it has run.
          await new Promise((turned) => setTimeout(turned));
        });
    }),
  );
});

/** Sends an edit whose file is still being copied. */
function sendWhileCopying() {
  // Only what the box reads of a message.
  const opener = {
    files: [],
    folders: [],
    message: { id: StoreId.newMessageId() },
    text: { text: "Plan the bake sale" },
  } as unknown as TurnOpener;
  const { unmount } = renderWithProviders(
    <EditMessageBox
      chatId={ChatIdSchema.parse("c1")}
      editing={{
        isSending: false,
        onCancel,
        onEdit: vi.fn(),
        onModelChange: vi.fn(),
        onModelChoiceChange: vi.fn(),
        onSend,
        onShowVersion: vi.fn(),
      }}
      opener={opener}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  return { unmount };
}

it("sends an edit once the file it was given is copied", async () => {
  sendWhileCopying();
  expect(onSend).not.toHaveBeenCalled();
  await land();
  expect(onSend).toHaveBeenCalledOnce();
  expect(onSend.mock.lastCall?.[1]).toMatchObject({ files: [COPY] });
});

it("sends no edit whose box has gone while it waits for a file", async () => {
  const { unmount } = sendWhileCopying();
  unmount();
  await land();
  expect(onSend).not.toHaveBeenCalled();
});

it("can be canceled while it waits for a file", () => {
  sendWhileCopying();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(onCancel).toHaveBeenCalledOnce();
});

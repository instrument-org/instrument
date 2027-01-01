import { renderWithDefaultStore, renderWithProviders } from "@/tests/render";
import { fireEvent, screen, within } from "@testing-library/react";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { describe, expect, it, vi } from "vitest";

import { WhenDoneCluster } from "./when-done-cluster";

const CHAT = ChatIdSchema.parse("harbor");
const MESSAGES = [
  { id: "a", prompt: "Then summarize it" },
  { id: "b", prompt: "And draft an email" },
];

const actions = () => ({
  onEdit: vi.fn(),
  onRemove: vi.fn(),
  onSendNow: vi.fn(),
  onStopAndSend: vi.fn(),
});

describe("WhenDoneCluster", () => {
  it("saves an edit only when the words changed, and Escape keeps them", () => {
    const given = actions();
    renderWithProviders(
      <WhenDoneCluster actions={given} chatId={CHAT} messages={MESSAGES} />,
    );
    const editSecond = () => {
      fireEvent.click(screen.getAllByRole("button", { name: "Edit" })[1]!);
      return screen.getByRole("textbox");
    };

    fireEvent.keyDown(editSecond(), { key: "Enter" });
    let box = editSecond();
    fireEvent.change(box, { target: { value: "Something else" } });
    fireEvent.keyDown(box, { key: "Escape" });
    box = editSecond();
    fireEvent.change(box, { target: { value: "  And draft a short email " } });
    fireEvent.keyDown(box, { key: "Enter" });

    expect(given.onEdit.mock.calls).toEqual([["b", "And draft a short email"]]);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("keeps an open edit's words through a reload until Save or Cancel", () => {
    // Each render a fresh store, as a reloaded window starts with.
    const cluster = () =>
      within(
        renderWithProviders(
          <WhenDoneCluster
            actions={actions()}
            chatId={CHAT}
            messages={MESSAGES}
          />,
        ).container,
      );
    const first = cluster();
    fireEvent.click(first.getAllByRole("button", { name: "Edit" })[1]!);
    fireEvent.change(first.getByRole("textbox"), {
      target: { value: "And draft a short email" },
    });

    const reloaded = cluster();
    expect(reloaded.getByRole("textbox")).toHaveProperty(
      "value",
      "And draft a short email",
    );
    fireEvent.keyDown(reloaded.getByRole("textbox"), { key: "Escape" });
    expect(cluster().queryByRole("textbox")).toBeNull();
  });

  it("keeps an open edit's words, and leaves the caret, as the chat goes and comes back", () => {
    // One store throughout, as a window has.
    const cluster = () =>
      renderWithDefaultStore(
        <WhenDoneCluster
          actions={actions()}
          chatId={CHAT}
          messages={MESSAGES}
        />,
      );
    const first = cluster();
    fireEvent.click(screen.getAllByRole("button", { name: "Edit" })[1]!);
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "And draft a short email" },
    });
    first.unmount();

    cluster();
    const box = screen.getByRole("textbox");
    expect(box).toHaveProperty("value", "And draft a short email");
    expect(document.activeElement).not.toBe(box);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("opens an edit with the caret after the words", () => {
    renderWithProviders(
      <WhenDoneCluster actions={actions()} chatId={CHAT} messages={MESSAGES} />,
    );

    fireEvent.click(screen.getAllByRole("button", { name: "Edit" })[1]!);

    const box = screen.getByRole<HTMLTextAreaElement>("textbox");
    expect(document.activeElement).toBe(box);
    expect([box.selectionStart, box.selectionEnd]).toEqual([18, 18]);
  });

  it("sends the bubble its menu was opened on", () => {
    const given = actions();
    renderWithProviders(
      <WhenDoneCluster actions={given} chatId={CHAT} messages={MESSAGES} />,
    );

    fireEvent.keyDown(screen.getAllByRole("button", { name: "More" })[1]!, {
      key: "Enter",
    });
    fireEvent.click(screen.getByRole("menuitem", { name: "Send Now" }));

    expect(given.onSendNow.mock.calls).toEqual([["b"]]);
    expect(given.onStopAndSend).not.toHaveBeenCalled();
  });
  it("opens a bubble's menu on a right-click of its words", () => {
    const given = actions();
    renderWithProviders(
      <WhenDoneCluster actions={given} chatId={CHAT} messages={MESSAGES} />,
    );

    fireEvent.contextMenu(screen.getByText("And draft an email"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Send Now" }));

    expect(given.onSendNow.mock.calls).toEqual([["b"]]);
  });
  it("opens a bubble's menu on a right-click of its ⋯", () => {
    const given = actions();
    renderWithProviders(
      <WhenDoneCluster actions={given} chatId={CHAT} messages={MESSAGES} />,
    );

    const [, second] = screen.getAllByRole("button", { name: "More" });
    fireEvent.contextMenu(second!);
    fireEvent.click(screen.getByRole("menuitem", { name: "Send Now" }));

    expect(given.onSendNow.mock.calls).toEqual([["b"]]);
  });
});

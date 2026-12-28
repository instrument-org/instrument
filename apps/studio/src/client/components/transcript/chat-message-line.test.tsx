import { ChatIdSchema } from "@instrument-org/workspace/client";
import { fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { renderWithProviders } from "@/tests/render";

import { WindowContext, type WindowContextValue } from "../window/context";
import { ChatMessageLine } from "./chat-message-line";

it("opens the message in place from the line, and the other chat from its title", () => {
  const openScreen = vi.fn();
  renderWithProviders(
    // Only openScreen is read by the line.
    <WindowContext.Provider
      value={{ openScreen } as unknown as WindowContextValue}
    >
      <ChatMessageLine
        row={{
          id: "message-1",
          kind: "chat-message",
          message: {
            chat: ChatIdSchema.parse("fares"),
            text: "Fares went up.",
            title: "Fare watch",
          },
        }}
      />
    </WindowContext.Provider>,
  );
  expect(screen.queryByText("Fares went up.")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Fare watch" }));
  expect(openScreen).toHaveBeenCalledWith("/chats/fares");
  expect(screen.queryByText("Fares went up.")).toBeNull();

  fireEvent.click(
    screen.getByRole("button", { name: "Message to Fare watch" }),
  );
  expect(screen.queryByText("Fares went up.")).not.toBeNull();
});

import { renderWithProviders } from "@/tests/render";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { fireEvent, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { ChatFilesButton } from "./chat-files-button";

const { answer, opened } = vi.hoisted(() => ({
  answer: { made: [] as object[], sent: [] as object[] },
  opened: vi.fn(),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      query: (route) =>
        route === "workspace.chats.live.files" ? answer : undefined,
    },
  ),
}));
vi.mock("@/client/hooks/use-open-target", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useGesturesFor: () => (target: { path: string }) => {
    const run = () => {
      opened(target.path);
    };
    return { destinations: [], onClick: run, primary: { run } };
  },
}));

const chatId = ChatIdSchema.parse("2026-11-14-roofer-quotes");

function file(name: string, isHere = true) {
  return {
    at: Date.UTC(2026, 10, 14, 12),
    computer: isHere ? undefined : "Kitchen Mac",
    hostPath: isHere ? `/tmp/${name}` : null,
    isHere,
    path: `/work/${name}`,
  };
}

afterEach(() => {
  opened.mockClear();
});

it("opens a chat's only file from the head", async () => {
  Object.assign(answer, { made: [file("quotes.pdf")], sent: [] });
  renderWithProviders(<ChatFilesButton chatId={chatId} />);

  fireEvent.click(
    await screen.findByRole("button", { name: "Open quotes.pdf" }),
  );

  expect(opened).toHaveBeenCalledExactlyOnceWith("/work/quotes.pdf");
});

it("lists an only file that is on another computer, naming the computer", async () => {
  Object.assign(answer, { made: [file("quotes.pdf", false)], sent: [] });
  renderWithProviders(<ChatFilesButton chatId={chatId} />);

  fireEvent.click(await screen.findByRole("button", { name: "1 file" }));

  expect(await screen.findByText("On Kitchen Mac")).toBeTruthy();
});

it("closes the list as a file in it opens", async () => {
  Object.assign(answer, {
    made: [file("quotes.pdf")],
    sent: [file("roof.png")],
  });
  renderWithProviders(<ChatFilesButton chatId={chatId} />);
  fireEvent.click(await screen.findByRole("button", { name: "2 files" }));

  fireEvent.click(await screen.findByRole("button", { name: "Open roof.png" }));

  expect(opened).toHaveBeenCalledExactlyOnceWith("/work/roof.png");
  expect(screen.queryByRole("button", { name: "Open roof.png" })).toBeNull();
});

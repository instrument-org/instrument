import { renderWithProviders } from "@/tests/render";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { type ComponentProps } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { ChatFilesButton } from "./chat-files-button";
import { WindowContext } from "./context";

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

// `as`: only what the menus read of a window is here.
const appWindow = {
  openScreen: vi.fn(),
} as unknown as ComponentProps<typeof WindowContext>["value"];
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

it.each([
  ["roof.png", true],
  ["Quotes/", false],
])("closes the list as the Info of %s opens", async (name, isFile) => {
  Object.assign(answer, { made: [file("quotes.pdf"), file(name)], sent: [] });
  renderWithProviders(
    <WindowContext value={appWindow}>
      <ChatFilesButton chatId={chatId} />
    </WindowContext>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "2 files" }));
  const card = `Open ${name.replace("/", "")}`;

  fireEvent.contextMenu(await screen.findByRole("button", { name: card }));
  const rows = await screen.findAllByRole("menuitem");
  expect(rows.some((row) => row.textContent === "Add to Chat")).toBe(isFile);
  fireEvent.click(await screen.findByRole("menuitem", { name: /Info/ }));

  await waitFor(() => {
    expect(screen.queryByRole("button", { name: card })).toBeNull();
  });
});

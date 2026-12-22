import { renderWithProviders } from "@/tests/render";
import {
  ChatIdSchema,
  DeviceIdSchema,
  type SessionMessageDataPart,
  StoreId,
} from "@instrument-org/workspace/client";
import { fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { installWindowStubs } from "../../tests/window-stubs";
import { PermissionAsksFoot } from "./permission-asks";
import { RunAnswerNote } from "./run-ask-card";

const { answer, asks } = vi.hoisted(() => ({
  answer: vi.fn(),
  asks: [] as Record<string, unknown>[],
}));

/** The calls the card makes, recorded rather than sent. */
vi.mock("@/client/rpc/client", async () => {
  const mutation = (mutationFn: (input: unknown) => unknown) => ({
    mutationOptions: (options: object) => ({ ...options, mutationFn }),
  });
  return {
    rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
      workspace: {
        chats: {
          live: {
            asks: {
              experimental_liveOptions: () => ({
                queryFn: () => asks,
                queryKey: ["asks"],
              }),
            },
          },
        },
        permissions: {
          declineAll: mutation(() => Promise.resolve()),
        },
        runCards: {
          answer: mutation((input) => {
            answer(input);
            return Promise.resolve();
          }),
        },
      },
    }),
  };
});

const chatId = ChatIdSchema.parse("test-chat");

function showRunCard(change: Record<string, unknown> = {}) {
  asks.length = 0;
  asks.push({
    answerable: true,
    askedAt: new Date(0),
    askers: [{ at: new Date(0), sessionId: StoreId.newSessionId() }],
    command: "python3 add_to_cart.py",
    computer: "Studio Mac",
    device: DeviceIdSchema.parse("dev_MAC00000"),
    here: true,
    id: "ask-0",
    kind: "run",
    reason: "Adds the 3 items you picked to your Fresh Basket cart.",
    title: "Add 3 items to your cart",
    ...change,
  });
  return renderWithProviders(<PermissionAsksFoot chatId={chatId} />);
}

beforeEach(() => {
  answer.mockReset();
});

afterEach(installWindowStubs);

describe("a run card", () => {
  it("names its button for the agent's action, and answers with it from another device", async () => {
    showRunCard({ action: "Add to cart", here: false });
    expect(await screen.findByText("Runs on Studio Mac")).toBeDefined();
    fireEvent.click(await screen.findByRole("button", { name: "Add to cart" }));
    await vi.waitFor(() => {
      expect(answer).toHaveBeenCalledWith({
        askId: "ask-0",
        decision: "run",
        id: chatId,
      });
    });
  });

  it("keeps its command folded under a caret until asked for", async () => {
    showRunCard({ command: "python3 add_to_cart.py" });
    const caret = await screen.findByRole("button", { name: "Show command" });
    expect(screen.queryByText(/add_to_cart\.py/)).toBeNull();
    fireEvent.click(caret);
    expect(caret.getAttribute("aria-expanded")).toBe("true");
    expect(await screen.findByText(/add_to_cart\.py/)).toBeDefined();
  });

  it("shows what its command acts on without being asked, and opens it with room to read", async () => {
    showRunCard({
      detail: "| Item | Price |\n| --- | --- |\n| Oat milk | $4 |",
    });
    expect(await screen.findByRole("cell", { name: "Oat milk" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Open detail" })).toBeDefined();
    expect(screen.queryByText(/add_to_cart\.py/)).toBeNull();
  });

  it("says Run when the agent named no action", async () => {
    showRunCard();
    expect(await screen.findByRole("button", { name: "Run" })).toBeDefined();
    expect(screen.queryByText(/Runs on/)).toBeNull();
  });

  it("goes from over the reply box while its command runs", async () => {
    const { queryClient } = showRunCard({
      answerable: false,
      running: { since: new Date(0) },
    });
    await vi.waitFor(() => {
      expect(queryClient.getQueryData(["asks"])).toBeDefined();
    });
    expect(screen.queryByText("Add 3 items to your cart")).toBeNull();
  });
});

describe("an answered run card", () => {
  const ran = {
    action: "Add to cart",
    ask: "ask-0",
    command: "python3 add_to_cart.py",
    exitCode: 0,
    output: "3 items added",
    result: "ran",
    title: "Add 3 items to your cart",
  } satisfies SessionMessageDataPart.RunAnswerDataPart;

  it.each([
    ["You pressed Add to cart", ran],
    ["Failed", { ...ran, exitCode: 2 }],
    ["Not now", { ...ran, output: undefined, result: "declined" }],
    ["Stopped", { ...ran, exitCode: undefined, result: "stopped" }],
    ["Couldn’t run", { ...ran, message: "No such folder", result: "failed" }],
  ] satisfies [string, SessionMessageDataPart.RunAnswerDataPart][])(
    "is a step row reading %s",
    async (word, data) => {
      renderWithProviders(<RunAnswerNote data={data} />);
      const row = await screen.findByRole("button", { expanded: false });
      expect(row.textContent).toBe(`Add 3 items to your cart${word}`);
    },
  );

  it("opens in place onto the command, what it printed and how it exited", async () => {
    renderWithProviders(
      <RunAnswerNote data={{ ...ran, exitCode: 2, output: "cart is full" }} />,
    );
    const row = await screen.findByRole("button", { name: /Failed/ });
    expect(screen.queryByText(/add_to_cart\.py/)).toBeNull();
    fireEvent.click(row);
    expect(row.getAttribute("aria-expanded")).toBe("true");
    expect(await screen.findByText(/add_to_cart\.py/)).toBeDefined();
    expect(screen.getByText("cart is full")).toBeDefined();
    expect(screen.getByText("Exit code 2")).toBeDefined();
  });

  it("opens onto what the card showed, above its command", async () => {
    renderWithProviders(
      <RunAnswerNote data={{ ...ran, detail: "Oat milk, $4" }} />,
    );
    fireEvent.click(await screen.findByRole("button", { expanded: false }));
    const detail = await screen.findByText("Oat milk, $4");
    const command = await screen.findByText(/add_to_cart\.py/);
    expect(
      detail.compareDocumentPosition(command) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("says why a run that couldn’t start didn’t", async () => {
    renderWithProviders(
      <RunAnswerNote
        data={{ ...ran, message: "No such folder", result: "failed" }}
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: /Couldn’t run/ }),
    );
    expect(await screen.findByText("No such folder")).toBeDefined();
  });
});

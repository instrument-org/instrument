import { renderWithProviders } from "@/tests/render";
import {
  ChatIdSchema,
  DeviceIdSchema,
  StoreId,
} from "@instrument-org/workspace/client";
import { fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { installWindowStubs } from "../../tests/window-stubs";
import { PermissionAsksFoot } from "./permission-asks";

const { answer, asks, stop } = vi.hoisted(() => ({
  answer: vi.fn(),
  asks: [] as Record<string, unknown>[],
  stop: vi.fn(),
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
          stop: mutation((input) => {
            stop(input);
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
    files: [
      {
        path: "/work/add_to_cart.py",
        sha256: "0".repeat(64),
        size: 20,
        text: "print('3 items added')\n",
      },
    ],
    here: true,
    id: "ask-0",
    kind: "run",
    reason: "Adds the 3 items you picked to your Fresh Basket cart.",
    running: false,
    title: "Add 3 items to your cart",
    ...change,
  });
  renderWithProviders(<PermissionAsksFoot chatId={chatId} />);
}

beforeEach(() => {
  answer.mockReset();
  stop.mockReset();
});

afterEach(installWindowStubs);

describe("a run card", () => {
  it("answers Run from another device, saying where it runs", async () => {
    showRunCard({ here: false });
    expect(await screen.findByText("Runs on Studio Mac")).toBeDefined();
    fireEvent.click(await screen.findByRole("button", { name: "Run" }));
    await vi.waitFor(() => {
      expect(answer).toHaveBeenCalledWith({
        askId: "ask-0",
        decision: "run",
        id: chatId,
      });
    });
  });

  it("opens a file the command uses to the text it had", async () => {
    showRunCard();
    fireEvent.click(
      await screen.findByRole("button", { name: "add_to_cart.py" }),
    );
    expect(await screen.findByText("print('3 items added')")).toBeDefined();
  });

  it("offers Stop while it runs on this computer, and only there", async () => {
    showRunCard({ answerable: false, running: true });
    fireEvent.click(await screen.findByRole("button", { name: "Stop" }));
    await vi.waitFor(() => {
      expect(stop).toHaveBeenCalledWith({ askId: "ask-0", id: chatId });
    });
    expect(screen.queryByRole("button", { name: "Run" })).toBeNull();
  });

  it("shows another computer's run without Stop", async () => {
    showRunCard({ answerable: false, here: false, running: true });
    expect(await screen.findByText("Running on Studio Mac…")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
  });
});

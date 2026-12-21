import { renderWithProviders } from "@/tests/render";
import {
  ChatIdSchema,
  DeviceIdSchema,
  type SessionMessageDataPart,
  StoreId,
} from "@instrument-org/workspace/client";
import { fireEvent, screen, within } from "@testing-library/react";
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
    ask: "ask-0",
    command: "python3 add_to_cart.py",
    exitCode: 0,
    output: "3 items added",
    result: "ran",
    title: "Add 3 items to your cart",
  } satisfies SessionMessageDataPart.RunAnswerDataPart;

  it.each([
    ["Done", ran],
    ["Didn’t finish", { ...ran, exitCode: 1 }],
    ["Not now", { ...ran, result: "declined" }],
  ] satisfies [string, SessionMessageDataPart.RunAnswerDataPart][])(
    "folds to its title over %s",
    async (word, data) => {
      renderWithProviders(<RunAnswerNote data={data} />);
      expect(await screen.findByText(word)).toBeDefined();
      expect(screen.getByText("Add 3 items to your cart")).toBeDefined();
    },
  );

  it("shows nothing of the command until Show Details in its ⋯ menu", async () => {
    renderWithProviders(<RunAnswerNote data={ran} />);
    await screen.findByText("Done");
    fireEvent.click(screen.getByText("Done"));
    expect(screen.queryByText("3 items added")).toBeNull();
    expect(screen.queryByText(/add_to_cart\.py/)).toBeNull();

    fireEvent.keyDown(screen.getByRole("button", { name: "More" }), {
      key: "Enter",
    });
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Show Details" }),
    );
    const details = await screen.findByRole("dialog");
    expect(within(details).getByText("3 items added")).toBeDefined();
    expect(within(details).getByText(/add_to_cart\.py/)).toBeDefined();
  });
});

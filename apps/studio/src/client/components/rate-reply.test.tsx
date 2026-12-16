import { reportDialogAtom } from "@/client/atoms/report-dialog";
import { renderWithDefaultStore } from "@/tests/render";
import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { beforeEach, expect, it, vi } from "vitest";

import { RateReply } from "./rate-reply";

const mocks = vi.hoisted(() => ({
  rate: vi.fn<(input: { rating: string }) => Promise<void>>(),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    workspace: { chats: { rateReply: { call: mocks.rate } } },
  }),
}));

const chatId = ChatIdSchema.parse("2026-12-14-pricing");
const messageId = StoreId.newMessageId();

beforeEach(() => {
  mocks.rate.mockReset().mockResolvedValue();
  getDefaultStore().set(reportDialogAtom, null);
});

it("opens Send feedback with the answer's tag and keeps the rating only once it is sent", async () => {
  renderWithDefaultStore(
    <RateReply chatId={chatId} messageId={messageId} rating={undefined} />,
  );
  fireEvent.keyDown(screen.getByRole("button", { name: "Rate this reply" }), {
    key: "Enter",
  });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Bad Result" }));
  const request = getDefaultStore().get(reportDialogAtom);
  expect(request).toMatchObject({
    chatId,
    kind: "feedback",
    surface: "reply-rating",
    tag: "bad",
  });
  expect(mocks.rate).not.toHaveBeenCalled();

  if (request?.kind !== "feedback") {
    throw new Error("Send feedback did not open");
  }
  request.onSent?.();
  await waitFor(() => {
    expect(mocks.rate).toHaveBeenCalledWith({
      id: chatId,
      messageId,
      rating: "bad",
    });
  });
});

import { scheduleInstructionsModalAtom } from "@/client/atoms/schedule-instructions-modal";
import { renderWithProviders } from "@/tests/render";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { ScheduleInstructionsModal } from "./schedule-instructions-modal";

const state = vi.hoisted(() => ({
  called: [] as [string, unknown][],
  schedule: undefined as unknown,
}));

vi.mock("@/client/components/window/chat-list-query", () => ({
  chatListOptions: () => ({
    queryFn: () => [{ id: "a", schedule: state.schedule }],
    queryKey: ["chat-list"],
  }),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      mutate: (route, input) => {
        state.called.push([route, input]);
        return null;
      },
    },
  ),
}));

const chatId = ChatIdSchema.parse("a");

function open() {
  const { store } = renderWithProviders(<ScheduleInstructionsModal />);
  act(() => {
    store.set(scheduleInstructionsModalAtom, { chatId });
  });
  return store;
}

beforeEach(() => {
  state.called = [];
  state.schedule = { instructions: "Check the price.", name: "Flour prices" };
});

it("shows what each run does and saves an edit, once there is one", async () => {
  const store = open();
  const field = await screen.findByRole("textbox", { name: "Instructions" });
  expect((field as HTMLTextAreaElement).value).toBe("Check the price.");
  const save = screen.getByRole("button", { name: "Save" });
  expect((save as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(field, { target: { value: "Check both prices." } });
  fireEvent.click(save);
  await waitFor(() => {
    expect(store.get(scheduleInstructionsModalAtom)).toBeNull();
  });
  expect(state.called).toEqual([
    [
      "workspace.chats.changeSchedule",
      {
        change: { instructions: "Check both prices.", kind: "instruct" },
        id: chatId,
      },
    ],
  ]);
});

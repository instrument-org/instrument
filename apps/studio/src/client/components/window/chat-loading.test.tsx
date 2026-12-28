import { LOADER_DELAY_MS } from "@/client/components/ui/delayed";
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ChatLoading, ChatLoadingScreen, ChatOpening } from "./chat-loading";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const pass = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};

it("keeps its ring up from one read to the next, counting the wait from the chat's opening", () => {
  const { queryByRole, rerender, unmount } = render(
    <ChatOpening>
      <ChatLoadingScreen />
    </ChatOpening>,
  );
  pass(LOADER_DELAY_MS - 1);
  expect(queryByRole("status")).toBeNull();
  pass(1);
  expect(queryByRole("status")).not.toBeNull();

  rerender(
    <ChatOpening>
      <main>
        <ChatLoading />
      </main>
    </ChatOpening>,
  );
  expect(queryByRole("status")).not.toBeNull();
  unmount();
});

import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { FileLoading, OneFileWait, SPINNER_DELAY_MS } from "./file-loading";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it("turns its ring as its one wait ends, with no second wait of the spinner's own", () => {
  const { queryByRole, unmount } = render(<FileLoading />);
  act(() => {
    vi.advanceTimersByTime(SPINNER_DELAY_MS - 1);
  });
  expect(queryByRole("status")).toBeNull();
  act(() => {
    vi.advanceTimersByTime(1);
  });
  expect(queryByRole("status")).not.toBeNull();
  unmount();
});

it("goes on with one wait as a viewer's next part takes over, and starts a later one afresh", () => {
  const wait = (part: null | string) => (
    <OneFileWait>{part && <FileLoading key={part} />}</OneFileWait>
  );
  const { queryByRole, rerender } = render(wait("code"));
  act(() => {
    vi.advanceTimersByTime(SPINNER_DELAY_MS);
  });
  rerender(wait("parse"));
  expect(queryByRole("status")).not.toBeNull();

  rerender(wait(null));
  act(() => {
    vi.advanceTimersByTime(SPINNER_DELAY_MS);
  });
  rerender(wait("saved"));
  expect(queryByRole("status")).toBeNull();
});

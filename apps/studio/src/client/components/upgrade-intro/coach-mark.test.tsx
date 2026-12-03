import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CoachMark } from "./coach-mark";

describe("CoachMark", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("goes on as its button would when what it points at never shows", () => {
    vi.useFakeTimers();
    const onClick = vi.fn();
    render(
      <CoachMark
        action={{ label: "Got it", onClick }}
        find={() => undefined}
        picture={null}
        side="left"
        step={{ at: 2, of: 2 }}
        title="All your chats live here"
      >
        The side panel lists all your chats.
      </CoachMark>,
    );
    act(() => {
      vi.advanceTimersByTime(1999);
    });
    expect(onClick).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onClick).toHaveBeenCalledOnce();
  });
});

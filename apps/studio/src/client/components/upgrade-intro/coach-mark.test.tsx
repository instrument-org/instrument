import { renderWithProviders } from "@/tests/render";
import { act } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CoachMark } from "./coach-mark";

describe("CoachMark", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("goes on as its button would when what it points at never shows", () => {
    vi.useFakeTimers();
    const onClick = vi.fn();
    renderWithProviders(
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

  it("waits for its window to be in sight before giving up on what it points at", () => {
    vi.useFakeTimers();
    const sight = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden");
    const onMissing = vi.fn();
    renderWithProviders(
      <CoachMark
        action={{ label: "Got it", onClick: vi.fn() }}
        find={() => undefined}
        onMissing={onMissing}
        side="left"
        title="All your chats live here"
      >
        The side panel lists all your chats.
      </CoachMark>,
    );
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(onMissing).not.toHaveBeenCalled();
    sight.mockReturnValue("visible");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      vi.advanceTimersByTime(2000);
    });
    expect(onMissing).toHaveBeenCalledExactlyOnceWith(false);
  });
});

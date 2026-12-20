import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  hasPreviewRoom,
  PREVIEW_FOLDER_MIN_PX,
  type PreviewPick,
  previewBounds,
  useRestingPick,
} from "./files-preview";

describe("hasPreviewRoom", () => {
  it.each([
    ["list", PREVIEW_FOLDER_MIN_PX, true],
    ["list", PREVIEW_FOLDER_MIN_PX - 1, false],
    ["list", undefined, false],
    ["columns", 2000, false],
    ["table", 2000, false],
    ["icons", 2000, false],
  ] as const)("%s at %s px: %s", (view, width, expected) => {
    expect(hasPreviewRoom(view, width)).toBe(expected);
  });
});

describe("previewBounds", () => {
  it("leaves the rows their narrowest and lets go under the minimum", () => {
    expect(previewBounds(1200)).toMatchInlineSnapshot(`
      {
        "initial": 860,
        "max": 900,
        "min": 340,
      }
    `);
    expect(previewBounds(PREVIEW_FOLDER_MIN_PX).max).toBe(
      previewBounds(PREVIEW_FOLDER_MIN_PX).min,
    );
  });
});

describe("useRestingPick", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const fileAt = (name: string): PreviewPick => ({
    kind: "look",
    target: { kind: "file", tab: { hostPath: `/folder/${name}`, name } },
  });
  const shownName = (pick: PreviewPick) =>
    pick.kind === "look" && pick.target.kind === "file"
      ? pick.target.tab.name
      : pick.kind;
  const arrow = (type: "keydown" | "keyup", repeat = false) => {
    window.dispatchEvent(new KeyboardEvent(type, { key: "ArrowDown", repeat }));
  };

  /** Presses down through `names` 50ms apart, returning what is shown just after each. */
  function walk(names: string[], { held }: { held: boolean }) {
    const { rerender, result } = renderHook(
      ({ pick }) => useRestingPick(pick),
      { initialProps: { pick: fileAt(names[0] ?? "") } },
    );
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    const seen: string[] = [];
    for (const name of names.slice(1)) {
      act(() => {
        arrow("keydown", held);
        rerender({ pick: fileAt(name) });
        if (!held) {
          arrow("keyup");
        }
      });
      act(() => {
        vi.advanceTimersByTime(50);
      });
      seen.push(shownName(result.current));
    }
    return { result, seen };
  }

  it("shows each image of quick separate presses", () => {
    expect(walk(["a.png", "b.png", "c.png", "d.png"], { held: false }).seen)
      .toMatchInlineSnapshot(`
        [
          "b.png",
          "c.png",
          "d.png",
        ]
      `);
  });

  it("shows the page quick separate presses stop on, once they rest", () => {
    const { result, seen } = walk(["a.html", "b.html", "c.html", "d.html"], {
      held: false,
    });
    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect([...seen, shownName(result.current)]).toMatchInlineSnapshot(`
      [
        "b.html",
        "b.html",
        "b.html",
        "d.html",
      ]
    `);
  });

  it("shows the image a held arrow stops on when it is let go of", () => {
    const { result, seen } = walk(["a.png", "b.png", "c.png", "d.png"], {
      held: true,
    });
    act(() => {
      arrow("keyup");
    });
    expect([...seen, shownName(result.current)]).toMatchInlineSnapshot(`
      [
        "a.png",
        "a.png",
        "a.png",
        "d.png",
      ]
    `);
  });
});

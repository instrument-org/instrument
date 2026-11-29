import { fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { initSystemContextMenuOnShift } from "./system-context-menu-on-shift";

describe("initSystemContextMenuOnShift", () => {
  let stop: (() => void) | undefined;
  afterEach(() => {
    stop?.();
  });

  it.each([
    { reachesSurface: true, shiftKey: false },
    { reachesSurface: false, shiftKey: true },
  ])(
    "with shift $shiftKey, a right click reaches the surface's menu: $reachesSurface",
    ({ reachesSurface, shiftKey }) => {
      stop = initSystemContextMenuOnShift();
      const onContextMenu = vi.fn((event: React.MouseEvent) => {
        event.preventDefault();
      });
      const { getByText } = render(
        <button onContextMenu={onContextMenu} type="button">
          Link
        </button>,
      );

      const shown = fireEvent.contextMenu(getByText("Link"), { shiftKey });

      expect(onContextMenu).toHaveBeenCalledTimes(reachesSurface ? 1 : 0);
      // Not canceled, so the system menu still opens.
      expect(shown).toBe(!reachesSurface);
    },
  );
});

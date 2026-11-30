import { findAgainForKeyboard } from "@/client/lib/find-targets";
import { commandsAnswered } from "@/client/lib/keyboard-place";
import { renderWithProviders } from "@/tests/render";
import { useRef } from "react";
import { describe, expect, it, vi } from "vitest";

import { useFindTarget } from "./use-find-target";

function Search({
  findAgain,
  openFind,
}: {
  findAgain?: (forward: boolean) => void;
  openFind: () => void;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  useFindTarget({ anchor, openFind, ...(findAgain ? { findAgain } : {}) });
  return <div ref={anchor} />;
}

describe("useFindTarget", () => {
  it("leaves Find Next gray for a filter, which has no next match, and opens the filter on ⌘G", () => {
    const openFind = vi.fn();
    const { unmount } = renderWithProviders(<Search openFind={openFind} />);
    expect(commandsAnswered()).toContain("findInPage");
    expect(commandsAnswered()).not.toContain("findAgain");
    findAgainForKeyboard(true);
    expect(openFind).toHaveBeenCalledOnce();
    unmount();
  });

  it("offers Find Next for a search with matches to step through", () => {
    const openFind = vi.fn();
    const findAgain = vi.fn();
    renderWithProviders(<Search findAgain={findAgain} openFind={openFind} />);
    expect(commandsAnswered()).toContain("findAgain");
    findAgainForKeyboard(false);
    expect(findAgain).toHaveBeenCalledWith(false);
    expect(openFind).not.toHaveBeenCalled();
  });
});

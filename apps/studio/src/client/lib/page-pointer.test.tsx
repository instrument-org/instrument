import { render } from "@testing-library/react";
import { useEffect } from "react";
import { expect, it } from "vitest";

import { isPointerHeld, usePointerHold } from "./page-pointer";

it("lets go of a hold whose component goes mid-hold", () => {
  const gutter: { hold?: () => void } = {};
  function Gutter() {
    const { hold } = usePointerHold("tab-held");
    useEffect(() => {
      gutter.hold = hold;
    }, [hold]);
    return null;
  }
  const { unmount } = render(<Gutter />);
  // The gutter is pressed, and its group closes before the release.
  gutter.hold?.();
  expect(document.documentElement.hasAttribute("data-tab-held")).toBe(true);
  unmount();
  expect(isPointerHeld("tab-held")).toBe(false);
  expect(document.documentElement.hasAttribute("data-tab-held")).toBe(false);
});

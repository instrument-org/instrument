import { renderWithProviders } from "@/tests/render";
import { screen } from "@testing-library/react";
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import { expect, it } from "vitest";

import { usePinnedWhileGoing } from "./card-motion";

function Going() {
  const pinned = usePinnedWhileGoing<HTMLDivElement>(useIsPresent());
  return (
    <motion.div
      exit={{ opacity: 0, transition: { duration: 60 } }}
      ref={pinned}
    >
      Card
    </motion.div>
  );
}

const card = (isShown: boolean) => (
  <AnimatePresence initial={false}>
    {isShown && <Going key="going" />}
  </AnimatePresence>
);

it("puts a card that comes back while it fades out back into the layout", () => {
  const { rerender } = renderWithProviders(card(true));
  rerender(card(false));
  expect(screen.getByText("Card").style.position).toBe("absolute");
  rerender(card(true));
  const { left, margin, pointerEvents, position, top, width } =
    screen.getByText("Card").style;
  expect({ left, margin, pointerEvents, position, top, width }).toEqual({
    left: "",
    margin: "",
    pointerEvents: "",
    position: "",
    top: "",
    width: "",
  });
});

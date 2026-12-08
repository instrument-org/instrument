import { AnimatePresence, motion } from "motion/react";
import { useRef } from "react";
import { expect, it } from "vitest";
import { render } from "vitest-browser-react";

import { PageFrameContext, usePageHeldThroughFold } from "./page-height-hold";

function Bar({
  duration = 0.1,
  isShown,
}: {
  duration?: number;
  isShown: boolean;
}) {
  const { barRef, onFoldLanded } = usePageHeldThroughFold(isShown);
  return (
    <AnimatePresence initial={false} onExitComplete={onFoldLanded}>
      {isShown && (
        <motion.div
          animate={{ height: "auto" }}
          exit={{ height: 0 }}
          initial={{ height: 0 }}
          onAnimationComplete={onFoldLanded}
          ref={barRef}
          style={{ flexShrink: 0, overflow: "hidden" }}
          transition={{ duration, ease: "linear" }}
        >
          <div style={{ height: 32 }} />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Tab({
  isSecondShown = false,
  isShown,
}: {
  isSecondShown?: boolean;
  isShown: boolean;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  return (
    <div style={{ display: "flex", flexDirection: "column", height: 400 }}>
      <PageFrameContext value={frameRef}>
        <Bar isShown={isShown} />
        {/* Slow enough that the first bar is still growing as it shows. */}
        <Bar duration={0.3} isShown={isSecondShown} />
      </PageFrameContext>
      {/* The page's height comes from a style sheet, as the app's does: the
        hold writes the page's inline height. */}
      <style>{"[data-testid=page] { height: 100%; }"}</style>
      <div ref={frameRef} style={{ flex: 1, minHeight: 0 }}>
        <div data-testid="page" />
      </div>
    </div>
  );
}

it("lays the page under a bar out once as the bar grows in, and once as it folds away", async () => {
  const screen = await render(<Tab isShown={false} />);
  const page = screen.getByTestId("page").element();
  if (!(page instanceof HTMLElement)) {
    throw new TypeError("no page");
  }
  const heights: number[] = [];
  const observer = new ResizeObserver(([entry]) => {
    if (entry) {
      heights.push(entry.contentRect.height);
    }
  });
  observer.observe(page);
  await expect.poll(() => heights).toEqual([400]);

  await screen.rerender(<Tab isShown />);
  // Let go once the bar has grown in, with nothing left on the page.
  await expect
    .poll(() => [heights.at(-1), page.style.height, page.offsetTop])
    .toEqual([368, "", 32]);
  expect(heights).toEqual([400, 368]);

  await screen.rerender(<Tab isShown={false} />);
  await expect
    .poll(() => [heights.at(-1), page.style.height, page.offsetTop])
    .toEqual([400, "", 0]);
  observer.disconnect();
  expect(heights).toEqual([400, 368, 400]);
});

it("lays the page out once more for a second bar that grows in over it before the first lands", async () => {
  const screen = await render(<Tab isShown={false} />);
  const page = screen.getByTestId("page").element();
  if (!(page instanceof HTMLElement)) {
    throw new TypeError("no page");
  }
  const heights: number[] = [];
  const observer = new ResizeObserver(([entry]) => {
    if (entry) {
      heights.push(entry.contentRect.height);
    }
  });
  observer.observe(page);
  await expect.poll(() => heights).toEqual([400]);

  await screen.rerender(<Tab isSecondShown isShown={false} />);
  await expect.poll(() => heights).toEqual([400, 368]);
  await screen.rerender(<Tab isSecondShown isShown />);
  await expect
    .poll(() => [heights.at(-1), page.style.height, page.offsetTop])
    .toEqual([336, "", 64]);
  observer.disconnect();
  expect(heights).toEqual([400, 368, 336]);
});

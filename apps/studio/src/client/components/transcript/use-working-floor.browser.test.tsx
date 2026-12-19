import { renderInBrowser } from "@/tests/render-browser";
import { useEffect, useLayoutEffect, useRef } from "react";
import { expect, it } from "vitest";

import { useWorkingFloor } from "./use-working-floor";

/** A working turn in a column that is watched, as the transcript's content is. */
function WatchedTurn({
  handedOn,
  height,
  isCardAway = false,
  isWorking = true,
  onCommit,
}: {
  handedOn?: number;
  height: string;
  isCardAway?: boolean;
  isWorking?: boolean;
  /** Called with the turn's height as the commit lands, before a frame paints. */
  onCommit?: (height: number) => void;
}) {
  const columnRef = useRef<HTMLDivElement>(null);
  const floorRef = useWorkingFloor(isWorking, isCardAway, handedOn);
  useLayoutEffect(() => {
    const turn = floorRef.current;
    if (turn && onCommit) {
      onCommit(turn.getBoundingClientRect().height);
    }
  });
  useEffect(() => {
    const column = columnRef.current;
    if (!column) {
      return;
    }
    const observer = new ResizeObserver(() => {});
    observer.observe(column);
    return () => {
      observer.disconnect();
    };
  }, []);
  return (
    <div ref={columnRef}>
      <div ref={floorRef}>
        <div data-testid="body" style={{ height }} />
      </div>
    </div>
  );
}

const frames = (count: number) =>
  new Promise<void>((resolve) => {
    let left = count;
    const next = () => {
      left -= 1;
      if (left === 0) {
        resolve();
      } else {
        requestAnimationFrame(next);
      }
    };
    requestAnimationFrame(next);
  });

it.each(["100.6px", "100.25px", "100px"])(
  "holds a turn %s tall without resizing it inside its observer",
  async (height) => {
    const loops: string[] = [];
    const onError = (event: ErrorEvent) => {
      if (event.message.startsWith("ResizeObserver loop")) {
        loops.push(event.message);
        event.preventDefault();
      }
    };
    window.addEventListener("error", onError);
    try {
      const { container, rerender } = await renderInBrowser(
        <WatchedTurn height="40px" />,
      );
      await frames(3);
      await rerender(<WatchedTurn height={height} />);
      await frames(3);
      const turn = container.querySelector<HTMLElement>(
        "div > div:has([data-testid=body])",
      );
      expect(loops).toEqual([]);
      expect(turn?.getBoundingClientRect().height).toBeCloseTo(
        Number.parseFloat(height),
        1,
      );
    } finally {
      window.removeEventListener("error", onError);
    }
  },
);

it("gives up the room it held as the card goes out of sight, then holds again", async () => {
  const { container, rerender } = await renderInBrowser(
    <WatchedTurn height="240px" />,
  );
  const turnHeight = () =>
    container
      .querySelector<HTMLElement>("div > div:has([data-testid=body])")
      ?.getBoundingClientRect().height;
  await frames(3);
  await rerender(<WatchedTurn height="40px" />);
  await frames(3);
  expect(turnHeight()).toBe(240);
  await rerender(<WatchedTurn height="40px" isCardAway />);
  await expect.poll(turnHeight).toBe(40);
  await new Promise((resolve) => setTimeout(resolve, 300));
  await rerender(<WatchedTurn height="80px" isCardAway />);
  await frames(3);
  await rerender(<WatchedTurn height="40px" isCardAway />);
  await frames(3);
  expect(turnHeight()).toBe(80);
});

it("gives the room at its end to what follows it as it stops working", async () => {
  // The browser setup cuts CSS transitions to nothing, and the curve the floor
  // closes on is what this is about.
  const cut = [...document.styleSheets].find((sheet) =>
    sheet.ownerNode?.textContent?.includes("transition-duration: 0s"),
  );
  if (cut) {
    cut.disabled = true;
  }
  try {
    const { rerender } = await renderInBrowser(<WatchedTurn height="240px" />);
    await frames(3);
    // Thinking goes as the turn ends, and the line under the turn takes its
    // room in the same frame, so the turn draws that frame without it.
    const committed: number[] = [];
    await rerender(
      <WatchedTurn
        handedOn={36}
        height="204px"
        isWorking={false}
        onCommit={(height) => committed.push(height)}
      />,
    );
    expect(committed).toEqual([204]);
  } finally {
    if (cut) {
      cut.disabled = false;
    }
  }
});

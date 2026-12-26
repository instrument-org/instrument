// A transcript drawn again for a reader who left it above its end: which words
// are at the top of the view, and which turns are drawn to get there. Measured,
// since jsdom has no layout.
import { renderInBrowser } from "@/tests/render-browser";
import { useLayoutEffect } from "react";
import { expect, it } from "vitest";

import {
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "../message-scroller";
import { type KeptRows } from "./far-rows";
import { type ReadingPlace } from "./reading-place";

const VIEW = 300;

interface Kept {
  place: ReadingPlace | undefined;
  rows: KeptRows;
}

const newKept = (): Kept => ({
  place: undefined,
  rows: { boxed: new Map(), states: new Map() },
});

const turns = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, index) => from + index);

/** The replies drawn, each time one mounts. */
const drawn: number[] = [];

function Reply({ index }: { index: number }) {
  useLayoutEffect(() => {
    drawn.push(index);
  }, [index]);
  return (
    <p data-transcript-row={`words-${index.toString()}`} style={{ margin: 0 }}>
      {`Reply ${index.toString()}: ${"the harbor wall and its berths ".repeat(30)}`}
    </p>
  );
}

/** Turns of a message and a reply, or a spinner before they are read. */
function Chat({
  kept,
  shown,
  width = 400,
}: {
  kept: Kept;
  shown: readonly number[];
  width?: number;
}) {
  return (
    <MessageScrollerProvider kept={kept}>
      <MessageScroller>
        <MessageScrollerViewport style={{ height: VIEW, width }}>
          <MessageScrollerContent
            style={{ display: "flex", flexDirection: "column", gap: 24 }}
          >
            {shown.length === 0 && <div style={{ height: 20 }} />}
            {shown.flatMap((index) => {
              const id = `turn-${index.toString()}`;
              return [
                <MessageScrollerItem
                  key={`${id}-message`}
                  messageId={id}
                  scrollAnchor
                  turnId={id}
                >
                  <div style={{ height: 40 }}>Message {index}</div>
                </MessageScrollerItem>,
                <MessageScrollerItem key={`${id}-reply`} turnId={id}>
                  <Reply index={index} />
                </MessageScrollerItem>,
              ];
            })}
          </MessageScrollerContent>
        </MessageScrollerViewport>
      </MessageScroller>
    </MessageScrollerProvider>
  );
}

function viewport() {
  const element = document.querySelector<HTMLElement>(
    "[data-slot=message-scroller-viewport]",
  );
  if (!element) {
    throw new Error("no viewport");
  }
  return element;
}

const words = (index: number) =>
  document.querySelector<HTMLElement>(
    `[data-transcript-row="words-${index.toString()}"]`,
  );

/** How far down reply `index` the view starts, as px and as a share of it. */
function into(index: number) {
  const reply = words(index)?.getBoundingClientRect();
  if (!reply) {
    throw new Error(`reply ${index.toString()} is not drawn`);
  }
  const px = viewport().getBoundingClientRect().top - reply.top;
  return { px, share: px / reply.height };
}

const below = () =>
  viewport().scrollHeight - viewport().scrollTop - viewport().clientHeight;

async function frames(count = 6) {
  for (let frame = 0; frame < count; frame++) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
}

/** Scrolls as a reader does, until the view starts `px` down reply `index`. */
async function readTo(index: number, px: number) {
  for (let step = 0; step < 60; step++) {
    const reply = words(index);
    const off = reply ? into(index).px - px : 500;
    if (reply && Math.abs(off) < 1) {
      return;
    }
    viewport().dispatchEvent(
      new WheelEvent("wheel", { bubbles: true, deltaY: -Math.sign(off) }),
    );
    viewport().scrollTop -= Math.min(off, 500);
    await frames(3);
  }
  throw new Error(`never reached reply ${index.toString()}`);
}

/** Draws a chat of `turns(10, 40)`, reads up to 50px down reply 20, and takes it away. */
async function leaveAt20() {
  const kept = newKept();
  const screen = await renderInBrowser(
    <Chat kept={kept} shown={turns(10, 40)} />,
  );
  // The first chat in the page is laid out again as its font comes in.
  await expect.poll(below).toBeLessThan(1);
  await readTo(20, 50);
  await frames();
  await screen.unmount();
  drawn.length = 0;
  return kept;
}

it.each([
  { name: "as it was", shown: turns(10, 40) },
  { name: "with one more message at its end", shown: turns(10, 41) },
  { name: "with older turns read in above", shown: turns(0, 40) },
])("comes back to the words its reader left, $name", async ({ shown }) => {
  const kept = await leaveAt20();
  await renderInBrowser(<Chat kept={kept} shown={shown} />);
  expect(into(20).px).toBeCloseTo(50, 0);
  await frames();
  expect(into(20).px).toBeCloseTo(50, 0);
});

it("draws only the turns around the place, the rest as boxes from the first render", async () => {
  const kept = await leaveAt20();
  await renderInBrowser(<Chat kept={kept} shown={turns(10, 40)} />);
  await frames();
  expect(drawn).toContain(20);
  expect(drawn).not.toContain(10);
  expect(drawn).not.toContain(39);
});

it("comes back to the same words in a narrower view", async () => {
  const kept = await leaveAt20();
  const share = 50 / (kept.place?.height ?? 0);
  await renderInBrowser(<Chat kept={kept} shown={turns(10, 40)} width={240} />);
  await frames();
  expect(into(20).share).toBeCloseTo(share, 1);
  expect(into(20).px).toBeGreaterThan(60);
});

it("waits for the turns to be read, and then comes back to the place", async () => {
  const kept = await leaveAt20();
  const screen = await renderInBrowser(<Chat kept={kept} shown={[]} />);
  await frames();
  await screen.rerender(<Chat kept={kept} shown={turns(10, 40)} />);
  await frames();
  expect(into(20).px).toBeCloseTo(50, 0);
});

it("leaves the reader where they scroll while it is being brought back", async () => {
  const kept = await leaveAt20();
  const screen = await renderInBrowser(
    <Chat kept={kept} shown={turns(10, 40)} />,
  );
  viewport().dispatchEvent(
    new WheelEvent("wheel", { bubbles: true, deltaY: 100 }),
  );
  viewport().scrollTop += 100;
  await frames();
  await screen.rerender(<Chat kept={kept} shown={turns(10, 42)} />);
  await frames();
  expect(into(20).px).toBeCloseTo(150, 0);
});

it.each([
  { name: "the turn its reader was at is gone", shown: turns(21, 40) },
  { left: "end", name: "its reader left it at its end", shown: turns(10, 42) },
])("opens at its end where $name", async ({ left, shown }) => {
  const kept = await leaveAt20();
  if (left === "end") {
    const screen = await renderInBrowser(
      <Chat kept={kept} shown={turns(10, 40)} />,
    );
    viewport().dispatchEvent(
      new WheelEvent("wheel", { bubbles: true, deltaY: 100 }),
    );
    // Boxes drawn on the way down can leave the end further than it was.
    for (let step = 0; step < 10; step++) {
      viewport().scrollTop = viewport().scrollHeight;
      await frames(2);
    }
    expect(kept.place).toBeUndefined();
    await screen.unmount();
  }
  await renderInBrowser(<Chat kept={kept} shown={shown} />);
  await frames();
  expect(below()).toBeLessThan(1);
});

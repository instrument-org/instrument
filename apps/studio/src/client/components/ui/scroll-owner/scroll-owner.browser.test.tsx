// The scroll owner in a real browser: where it puts a message just sent, how
// it follows a reply that outgrows the room under it, and what the reader's
// own scrolling does. Measured, since jsdom has no layout.
import { renderInBrowser } from "@/tests/render-browser";
import { noop } from "radashi";
import { Fragment, type RefObject, useLayoutEffect, useState } from "react";
import { expect, it, onTestFinished, vi } from "vitest";
import { userEvent } from "vitest/browser";

import {
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
  useBringBackIntoView,
  useMessageScroller,
  useScrollingBack,
} from "../message-scroller";

const PEEK = 80;
const PADDING = 16;

type Arming = ReturnType<typeof useMessageScroller>["armSlide"];

let send: (options?: {
  armed: boolean;
  sentFrom?: Parameters<Arming>[0];
}) => void = noop;
let grow: (by?: number) => void = noop;

function Arm({ armRef }: { armRef: RefObject<Arming> }) {
  const { armSlide } = useMessageScroller();
  useLayoutEffect(() => {
    armRef.current = armSlide;
  }, [armRef, armSlide]);
  return null;
}

const armRef: RefObject<Arming> = { current: noop };

const scrollingBack: boolean[] = [];

/** Notes each render `useScrollingBack` asks for. */
function NoteScrollingBack() {
  const { isScrollingBack } = useScrollingBack();
  useLayoutEffect(() => {
    scrollingBack.push(isScrollingBack);
  });
  return null;
}

function Harness() {
  const [sent, setSent] = useState(2);
  const [reply, setReply] = useState(40);
  send = ({ armed, sentFrom } = { armed: true }) => {
    if (armed) {
      armRef.current(sentFrom);
    }
    setSent((count) => count + 1);
  };
  grow = (by = 30) => {
    setReply((height) => height + by);
  };
  return (
    <MessageScrollerProvider autoScroll scrollPreviousItemPeek={PEEK}>
      <MessageScroller>
        <MessageScrollerViewport style={{ height: 400 }}>
          <MessageScrollerContent
            data-content
            style={{
              display: "flex",
              flexDirection: "column",
              padding: PADDING,
            }}
          >
            {Array.from({ length: sent }, (_, index) => (
              <Fragment key={index}>
                <MessageScrollerItem
                  data-sent
                  scrollAnchor
                  style={{ height: 40 }}
                >
                  <div data-sent-bubble style={{ marginLeft: 200 }}>
                    <div data-slot="user-message-content">Words</div>
                  </div>
                  <p data-message-label>Queued</p>
                </MessageScrollerItem>
                <MessageScrollerItem
                  style={{ height: index === sent - 1 ? reply : 600 }}
                />
              </Fragment>
            ))}
          </MessageScrollerContent>
          <Arm armRef={armRef} />
          <NoteScrollingBack />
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

function sentTop() {
  const sent = document.querySelectorAll("[data-sent]");
  return (
    (sent[sent.length - 1]?.getBoundingClientRect().top ?? 0) -
    viewport().getBoundingClientRect().top
  );
}

const isSliding = () =>
  (document.querySelector("[data-content]")?.getAnimations().length ?? 0) > 0;

/** Every frame's painted place until `ms` has passed, with `at` run on the way. */
async function frames(ms: number, at: Record<number, () => void> = {}) {
  const seen: { scrollTop: number; top: number }[] = [];
  const waiting = new Map(Object.entries(at));
  const start = performance.now();
  while (performance.now() - start < ms) {
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = () => {
          seen.push({ scrollTop: viewport().scrollTop, top: sentTop() });
          resolve();
        };
        port2.postMessage(0);
      });
    });
    for (const [when, run] of waiting) {
      if (performance.now() - start >= Number(when)) {
        waiting.delete(when);
        run();
      }
    }
  }
  return seen;
}

it("holds the message's place while the reply grows under a slide", async () => {
  await renderInBrowser(<Harness />);
  await frames(100);
  send();
  await vi.waitFor(() => {
    expect(isSliding()).toBe(true);
  });
  const seen = await frames(500, { 60: grow, 120: grow, 180: grow });
  // Moving only up, with no step from the scroller's own moves, to where it rests.
  const tops = seen.map(({ top }) => top);
  for (const [index, top] of tops.entries()) {
    expect(top).toBeLessThanOrEqual((tops[index - 1] ?? top) + 0.5);
  }
  expect(tops.at(-1)).toBeCloseTo(PADDING + PEEK, 0);
  expect(new Set(seen.map(({ scrollTop }) => scrollTop)).size).toBe(1);
  expect(isSliding()).toBe(false);
});

it("jumps when nothing armed the slide", async () => {
  await renderInBrowser(<Harness />);
  await frames(100);
  // The way a message from another computer, or a retry, arrives.
  send({ armed: false });
  const seen = await frames(100);
  expect(seen.at(0)?.top).toBeCloseTo(PADDING + PEEK, 0);
  expect(isSliding()).toBe(false);
});

it("stops where it is when the reader scrolls, and is not pulled back", async () => {
  await renderInBrowser(<Harness />);
  await frames(100);
  send();
  await vi.waitFor(() => {
    expect(isSliding()).toBe(true);
  });
  await frames(40);
  const before = sentTop();
  expect(before).toBeGreaterThan(PADDING + PEEK + 20);
  viewport().dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
  expect(isSliding()).toBe(false);
  expect(sentTop()).toBeCloseTo(before, 0);
  grow();
  const seen = await frames(120);
  expect(seen.at(-1)?.top).toBeCloseTo(before, 0);
});

it("keeps the room under a message whole while the reply under it grows by fractions of a pixel", async () => {
  await renderInBrowser(<Harness />);
  await frames(100);
  send({ armed: false });
  await frames(50);
  const content = document.querySelector("[data-content]");
  // A line of a reply's text is 22.5px tall, so the content's height is a
  // whole pixel only at every other line. Room short of the viewport's
  // bottom lets the browser pull the scroll position back by the shortfall,
  // which on a 2x screen moves the whole transcript a device pixel.
  const shortfalls: number[] = [];
  for (let line = 0; line < 4; line++) {
    grow(22.5);
    await frames(50);
    shortfalls.push(
      viewport().getBoundingClientRect().bottom -
        (content?.getBoundingClientRect().bottom ?? 0),
    );
  }
  expect(Math.max(...shortfalls)).toBeLessThanOrEqual(0);
  expect(sentTop()).toBeCloseTo(PADDING + PEEK, 0);
});

it("brings the end up over several frames as a reply is followed, and stops where a reader scrolls up", async () => {
  await renderInBrowser(<Harness />);
  await frames(100);
  send({ armed: false });
  await frames(50);
  // The first step is the one that turns the held message to following.
  for (const by of [300, 41]) {
    const from = sentTop();
    grow(by);
    const tops = (await frames(400)).map(({ top }) => top);
    const to = tops.at(-1) ?? from;
    expect(from - to).toBeGreaterThan(20);
    expect(
      tops.filter((top) => top < from - 1 && top > to + 1).length,
    ).toBeGreaterThan(3);
    for (const [index, top] of tops.entries()) {
      expect(top).toBeLessThanOrEqual((tops[index - 1] ?? from) + 0.5);
    }
    expect(below()).toBeCloseTo(0, 0);
  }

  grow(41);
  await vi.waitFor(() => {
    expect(isSliding()).toBe(true);
  });
  const seen = sentTop();
  viewport().dispatchEvent(
    new WheelEvent("wheel", { bubbles: true, deltaY: -40 }),
  );
  expect(isSliding()).toBe(false);
  expect(sentTop()).toBeCloseTo(seen, 0);
});

/** How far the content ends below the viewport's bottom edge. */
function below() {
  const element = viewport();
  const rows = document.querySelectorAll("[data-message-scroller-item]");
  const last = rows[rows.length - 1];
  return (
    (last?.getBoundingClientRect().bottom ?? 0) +
    PADDING -
    element.getBoundingClientRect().bottom
  );
}

it("follows the reply's end once it outgrows the room under the message", async () => {
  await renderInBrowser(<Harness />);
  await frames(100);
  send({ armed: false });
  await frames(50);
  // Taller than the room left under the message.
  const seen = await frames(400, {
    0: () => {
      grow(200);
    },
    80: () => {
      grow(200);
    },
    160: () => {
      grow(200);
    },
  });
  expect(seen.at(-1)?.top).toBeLessThan(PADDING + PEEK - 100);
  expect(below()).toBeCloseTo(0, 0);
});

it("leaves the reader where they scrolled to, and follows again once they scroll back", async () => {
  await renderInBrowser(<Harness />);
  await frames(100);
  send({ armed: false });
  await frames(50);
  grow(800);
  await frames(50);
  expect(below()).toBeCloseTo(0, 0);
  const element = viewport();
  element.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
  element.scrollTop -= 200;
  await frames(50);
  const kept = element.scrollTop;
  grow(300);
  await frames(50);
  expect(element.scrollTop).toBeCloseTo(kept, 0);
  element.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
  element.scrollTop = element.scrollHeight;
  await frames(50);
  grow(300);
  await frames(50);
  expect(below()).toBeCloseTo(0, 0);
});

it("clears the scrollbar's thumb while following a growing end, and brings it back once the reader scrolls", async () => {
  await renderInBrowser(<Harness />);
  await frames(100);
  send({ armed: false });
  await frames(50);
  grow(800);
  await frames(50);
  const element = viewport();
  expect(below()).toBeCloseTo(0, 0);
  expect(getComputedStyle(element).scrollbarColor).toBe(
    "rgba(0, 0, 0, 0) rgba(0, 0, 0, 0)",
  );
  element.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
  element.scrollTop -= 200;
  await frames(50);
  expect(getComputedStyle(element).scrollbarColor).not.toContain(
    "rgba(0, 0, 0, 0) rgba",
  );
});

it.each([
  ["down at the end", { deltaY: 40 }],
  ["sideways", { deltaX: 40, deltaY: 2 }],
])(
  "keeps following through a wheel %s, which cannot move the transcript",
  async (_, wheel) => {
    await renderInBrowser(<Harness />);
    await frames(100);
    send({ armed: false });
    await frames(50);
    grow(800);
    await frames(50);
    expect(below()).toBeCloseTo(0, 0);
    viewport().dispatchEvent(
      new WheelEvent("wheel", { bubbles: true, ...wheel }),
    );
    grow(300);
    await frames(50);
    expect(below()).toBeCloseTo(0, 0);
  },
);

it("keeps following when the content gets shorter for a moment", async () => {
  await renderInBrowser(<Harness />);
  await frames(100);
  send({ armed: false });
  await frames(50);
  grow(800);
  await frames(50);
  // A row closing lowers the scroll position with no one scrolling.
  grow(-300);
  await frames(50);
  grow(500);
  await frames(50);
  expect(below()).toBeCloseTo(0, 0);
});

/** Turns the wheel over the transcript, which moves it by as much. */
async function turnWheel(deltaY: number) {
  viewport().dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY }));
  viewport().scrollTop += deltaY;
  await frames(20);
}

it("tells a reader scrolling back from one who turned around, once per turn", async () => {
  await renderInBrowser(<Harness />);
  await frames(100);
  send({ armed: false });
  grow(800);
  await frames(50);
  scrollingBack.length = 0;
  // A finger settling.
  await turnWheel(-10);
  expect(scrollingBack).toEqual([]);
  for (let turn = 0; turn < 6; turn++) {
    await turnWheel(-40);
  }
  expect(scrollingBack).toEqual([true]);
  await turnWheel(4);
  expect(scrollingBack).toEqual([true]);
  await turnWheel(6);
  expect(scrollingBack).toEqual([true, false]);
  await turnWheel(-40);
  await turnWheel(-40);
  expect(scrollingBack).toEqual([true, false, true]);
  // The end, reached without the wheel.
  viewport().scrollTop = viewport().scrollHeight;
  await frames(50);
  expect(scrollingBack).toEqual([true, false, true, false]);
});

it("reads the way the reader is headed from the keys too", async () => {
  await renderInBrowser(<Harness />);
  await frames(100);
  send({ armed: false });
  grow(1600);
  await frames(50);
  scrollingBack.length = 0;
  viewport().focus();
  await userEvent.keyboard("{PageUp}");
  await vi.waitFor(() => {
    expect(scrollingBack).toEqual([true]);
  });
  await userEvent.keyboard("{ArrowDown}");
  await vi.waitFor(() => {
    expect(scrollingBack).toEqual([true, false]);
  });
  await userEvent.keyboard("{Shift>} {/Shift}");
  await vi.waitFor(() => {
    expect(scrollingBack).toEqual([true, false, true]);
  });
});

it("takes no move of the page's own for the reader scrolling back or on", async () => {
  await renderInBrowser(<Harness />);
  await frames(100);
  send({ armed: false });
  grow(800);
  await frames(50);
  await turnWheel(-40);
  await turnWheel(40);
  await turnWheel(-10);
  scrollingBack.length = 0;
  viewport().scrollTop -= 300;
  await frames(50);
  expect(scrollingBack).toEqual([]);
  await turnWheel(-40);
  expect(scrollingBack).toEqual([true]);
  // As older turns landing above push the view down.
  viewport().scrollTop += 200;
  await frames(50);
  expect(scrollingBack).toEqual([true]);
});

let load: () => void = noop;

/** A chat opened cold: a spinner first, then one message and a long reply, taken to the end as they land. */
function ColdOpen() {
  const [isLoaded, setIsLoaded] = useState(false);
  load = () => {
    setIsLoaded(true);
  };
  return (
    <MessageScrollerProvider autoScroll scrollPreviousItemPeek={PEEK}>
      <MessageScroller>
        <MessageScrollerViewport style={{ height: 400 }}>
          <MessageScrollerContent
            style={{
              display: "flex",
              flexDirection: "column",
              padding: PADDING,
            }}
          >
            {isLoaded ? (
              <>
                <MessageScrollerItem
                  data-sent
                  scrollAnchor
                  style={{ height: 40 }}
                />
                <MessageScrollerItem style={{ height: 900 }} />
              </>
            ) : (
              <div style={{ height: 20 }} />
            )}
          </MessageScrollerContent>
          <TakeEnd signal={isLoaded ? "loaded" : "loading"} />
        </MessageScrollerViewport>
      </MessageScroller>
    </MessageScrollerProvider>
  );
}

function TakeEnd({ signal }: { signal: string }) {
  const { scrollToEnd } = useMessageScroller();
  useLayoutEffect(() => {
    scrollToEnd();
  }, [scrollToEnd, signal]);
  return null;
}

it("opens a chat with one message at its end once its messages land after a spinner", async () => {
  await renderInBrowser(<ColdOpen />);
  await frames(100);
  load();
  await frames(100);
  expect(below()).toBeCloseTo(0, 0);
});

let endTurn: () => void = noop;
let addTail: (height: number) => void = noop;

/** A turn's reply at the end, then, once nothing can arrive, a card under it. */
function AfterTurn() {
  const [isLive, setIsLive] = useState(true);
  const [tail, setTail] = useState(0);
  endTurn = () => {
    setIsLive(false);
  };
  addTail = setTail;
  return (
    <MessageScrollerProvider autoScroll={isLive} scrollPreviousItemPeek={PEEK}>
      <MessageScroller>
        <MessageScrollerViewport style={{ height: 400 }}>
          <MessageScrollerContent
            style={{
              display: "flex",
              flexDirection: "column",
              padding: PADDING,
            }}
          >
            <MessageScrollerItem style={{ height: 900 }} />
            <MessageScrollerItem style={{ height: tail }} />
          </MessageScrollerContent>
          <TakeEnd signal="open" />
          <PressToEnd />
        </MessageScrollerViewport>
      </MessageScroller>
    </MessageScrollerProvider>
  );
}

it.each([
  { landsInView: true, name: "keeps in view for a reader at the end" },
  { landsInView: false, name: "leaves below a reader who scrolled up" },
])("a card landing under a finished turn: $name", async ({ landsInView }) => {
  await renderInBrowser(<AfterTurn />);
  await frames(100);
  endTurn();
  // Long past the window that holds the end after the chat was taken
  // there, as a card that lands once the chat comes to rest is.
  const now = performance.now.bind(performance);
  const later = vi
    .spyOn(performance, "now")
    .mockImplementation(() => now() + 10_000);
  await frames(100);
  if (!landsInView) {
    viewport().dispatchEvent(
      new WheelEvent("wheel", { bubbles: true, deltaY: -40 }),
    );
    viewport().scrollTop -= 40;
    await frames(50);
  }
  addTail(40);
  await frames(400);
  expect(below()).toBeCloseTo(landsInView ? 0 : 80, 0);
  later.mockRestore();
});

let pressToEnd: () => void = noop;

function PressToEnd() {
  const { scrollToEnd } = useMessageScroller();
  useLayoutEffect(() => {
    pressToEnd = () => {
      scrollToEnd({ behavior: "smooth" });
    };
  }, [scrollToEnd]);
  return null;
}

it("offers no scroll to the end while a smooth one is on its way there", async () => {
  await renderInBrowser(<AfterTurn />);
  endTurn();
  addTail(20_000);
  await frames(50);
  viewport().dispatchEvent(
    new WheelEvent("wheel", { bubbles: true, deltaY: -40 }),
  );
  viewport().scrollTop = 0;
  await frames(50);
  expect(viewport().dataset.scrollable).toBe("end");

  const offered: (string | undefined)[] = [];
  viewport().addEventListener("scroll", () => {
    offered.push(viewport().dataset.scrollable);
  });
  const ended = new Promise((resolve) => {
    viewport().addEventListener("scrollend", resolve, { once: true });
  });
  pressToEnd();
  await ended;
  expect(offered.length).toBeGreaterThan(5);
  expect(offered.filter((edges) => edges?.includes("end"))).toEqual([]);
  expect(below()).toBeCloseTo(0, 0);
});

it("stops a smooth scroll to the end where the reader scrolls up", async () => {
  await renderInBrowser(<AfterTurn />);
  endTurn();
  addTail(20_000);
  await frames(50);
  const wheelUp = () =>
    viewport().dispatchEvent(
      new WheelEvent("wheel", { bubbles: true, deltaY: -40 }),
    );
  wheelUp();
  viewport().scrollTop = 0;
  await frames(50);

  pressToEnd();
  await expect.poll(() => viewport().scrollTop).toBeGreaterThan(0);
  wheelUp();
  // The browser can draw one more step of its scroll before it stops.
  await frames(50);
  const stopped = viewport().scrollTop;
  await frames(200);
  expect(viewport().scrollTop).toBe(stopped);
  expect(viewport().dataset.scrollable).toContain("end");
});

let resize: (size: { height?: number; width?: number }) => void = noop;
let release: () => void = noop;

/**
 * A finished chat of one message and its reply, whose text wraps taller in a
 * narrower pane.
 */
function Wrapping({ words }: { words: number }) {
  const [size, setSize] = useState({ height: 400, width: 800 });
  const [sent, setSent] = useState(false);
  resize = (next) => {
    setSize((now) => ({ ...now, ...next }));
  };
  send = () => {
    setSent(true);
  };
  return (
    <MessageScrollerProvider scrollPreviousItemPeek={PEEK}>
      <MessageScroller>
        <MessageScrollerViewport style={size}>
          <MessageScrollerContent
            style={{
              display: "flex",
              flexDirection: "column",
              padding: PADDING,
            }}
          >
            <div />
            {sent && (
              <>
                <MessageScrollerItem scrollAnchor style={{ height: 40 }} />
                <MessageScrollerItem style={{ font: "16px/20px monospace" }}>
                  {"word ".repeat(words)}
                </MessageScrollerItem>
              </>
            )}
          </MessageScrollerContent>
          <Release />
        </MessageScrollerViewport>
      </MessageScroller>
    </MessageScrollerProvider>
  );
}

function Release() {
  const { releaseAutoScroll } = useMessageScroller();
  useLayoutEffect(() => {
    release = releaseAutoScroll;
  }, [releaseAutoScroll]);
  return null;
}

const mode = () => viewport().dataset.scrollMode;

it.each([
  { change: { width: 400 }, name: "narrows" },
  { change: { height: 250 }, name: "gets shorter" },
])("keeps the end in view as the pane $name", async ({ change }) => {
  // Past the window that holds the end after a chat is opened.
  const now = performance.now.bind(performance);
  const later = vi.spyOn(performance, "now");
  onTestFinished(() => {
    later.mockRestore();
  });
  const settle = async () => {
    later.mockImplementation(() => now() + 10_000);
    await frames(50);
  };
  // A sent message and its reply that fit, held near the top.
  const { unmount } = await renderInBrowser(<Wrapping words={200} />);
  await frames(50);
  send();
  await settle();
  expect(mode()).toBe("anchor");
  resize(change);
  await frames(50);
  expect(viewport().scrollTop).toBeGreaterThan(0);
  expect(below()).toBeCloseTo(0, 0);
  await unmount();
  later.mockImplementation(now);

  // At the end of a long chat, following released by opening something.
  await renderInBrowser(<Wrapping words={1000} />);
  await frames(50);
  send();
  await frames(50);
  release();
  viewport().scrollTop = viewport().scrollHeight;
  await settle();
  expect(mode()).toBe("keep");
  resize(change);
  await frames(50);
  expect(below()).toBeCloseTo(0, 0);
});

it("leaves a reader who scrolled up where they are as the pane gets shorter", async () => {
  await renderInBrowser(<Wrapping words={1000} />);
  await frames(50);
  send();
  await frames(50);
  release();
  viewport().scrollTop = 100;
  await frames(50);
  resize({ height: 250 });
  await frames(50);
  expect(viewport().scrollTop).toBe(100);
});

let loadOlder: () => void = noop;

/**
 * A chat whose older turns load a page at a time above a loader row, which
 * goes with the last page.
 */
function Paged() {
  const [first, setFirst] = useState(20);
  loadOlder = () => {
    setFirst((index) => index - 10);
  };
  return (
    <MessageScrollerProvider>
      <MessageScroller>
        <MessageScrollerViewport style={{ height: 400 }}>
          <MessageScrollerContent
            style={{ display: "flex", flexDirection: "column", gap: 24 }}
          >
            {first > 0 && <div style={{ height: 24 }} />}
            {Array.from({ length: 30 - first }, (_, index) => (
              <MessageScrollerItem
                data-turn={first + index}
                key={first + index}
                scrollAnchor
                style={{ height: 150 }}
              />
            ))}
          </MessageScrollerContent>
        </MessageScrollerViewport>
      </MessageScroller>
    </MessageScrollerProvider>
  );
}

it.each([
  { name: "a page of older turns loads", pages: 1 },
  { name: "the last page loads and the loader goes", pages: 2 },
])("keeps the reader's place at the very top when $name", async ({ pages }) => {
  await renderInBrowser(<Paged />);
  await frames(100);
  for (let page = 1; page <= pages; page++) {
    viewport().dispatchEvent(
      new WheelEvent("wheel", { bubbles: true, deltaY: -40 }),
    );
    viewport().scrollTop = 0;
    await frames(50);
    const reading = document.querySelector("[data-turn]");
    const before = reading?.getBoundingClientRect().top;
    loadOlder();
    const seen = await frames(100);
    // Painted in place from the first frame, without a step.
    expect(new Set(seen.map(({ scrollTop }) => scrollTop)).size).toBe(1);
    expect(reading?.getBoundingClientRect().top).toBeCloseTo(before ?? NaN, 0);
  }
});

it("brings a row wholly out of view back by the least move, and leaves one partly in view", async () => {
  let bringBack: ((element: HTMLElement) => void) | undefined;
  function Bring() {
    bringBack = useBringBackIntoView();
    return null;
  }
  await renderInBrowser(
    <MessageScrollerProvider>
      <MessageScroller>
        <MessageScrollerViewport style={{ height: 400 }}>
          <MessageScrollerContent
            style={{ display: "flex", flexDirection: "column" }}
          >
            {Array.from({ length: 10 }, (_, index) => (
              <MessageScrollerItem
                data-row
                key={index}
                style={{ height: 200 }}
              />
            ))}
          </MessageScrollerContent>
          <Bring />
        </MessageScrollerViewport>
      </MessageScroller>
    </MessageScrollerProvider>,
  );
  const rows = [...document.querySelectorAll<HTMLElement>("[data-row]")];
  const place = (row: HTMLElement | undefined) => {
    const pane = viewport().getBoundingClientRect();
    const box = row?.getBoundingClientRect();
    return {
      bottom: (box?.bottom ?? 0) - pane.top,
      top: (box?.top ?? 0) - pane.top,
    };
  };
  await frames(50);
  viewport().scrollTop = 300;
  await frames(50);
  bringBack?.(rows[1] as HTMLElement);
  expect(viewport().scrollTop).toBe(300);

  bringBack?.(rows[6] as HTMLElement);
  await frames(50);
  expect(place(rows[6]).bottom).toBeLessThanOrEqual(400);
  expect(place(rows[6]).bottom).toBeGreaterThan(350);

  bringBack?.(rows[0] as HTMLElement);
  await frames(50);
  expect(place(rows[0]).top).toBeGreaterThanOrEqual(0);
  expect(place(rows[0]).top).toBeLessThan(50);
});

it("brings the message sent straight from where its words stood in the box", async () => {
  await renderInBrowser(<Harness />);
  await frames(100);
  const sentFrom = { left: 30, top: 380 };
  send({ armed: true, sentFrom });
  await vi.waitFor(() => {
    expect(isSliding()).toBe(true);
  });
  const words = [
    ...document.querySelectorAll("[data-slot=user-message-content]"),
  ].at(-1);
  const moving = document.getAnimations();
  const at = (time: number) => {
    for (const each of moving) {
      each.pause();
      each.currentTime = time;
    }
    const rect = words?.getBoundingClientRect();
    return { left: rect?.left ?? 0, top: rect?.top ?? 0 };
  };
  const start = at(0);
  expect(start.left).toBeCloseTo(sentFrom.left, 0);
  expect(start.top).toBeCloseTo(sentFrom.top, 0);
  const middle = at(120);
  // The label under it waits for it to land.
  const label = [...document.querySelectorAll("[data-message-label]")].at(-1);
  expect(label && getComputedStyle(label).opacity).toBe("0");
  const end = at(359.9);
  // On the line between the two all the way, the slide under it included.
  const share = (middle.left - start.left) / (end.left - start.left);
  expect(share).toBeGreaterThan(0.2);
  expect((middle.top - start.top) / (end.top - start.top)).toBeCloseTo(
    share,
    1,
  );
});

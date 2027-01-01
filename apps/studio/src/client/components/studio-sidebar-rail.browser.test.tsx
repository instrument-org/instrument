import { StudioSidebarRail } from "@/client/components/studio-sidebar-rail";
import {
  FOLLOWS_SLIDE,
  heldThroughSlides,
  WIDEST_THROUGH_SLIDE,
} from "@/client/lib/page-width-hold";
import { renderInBrowser } from "@/tests/render-browser";
import { atom } from "jotai";
import { MotionGlobalConfig } from "motion/react";
import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { expect, it, onTestFinished } from "vitest";

const WIDTH = 176;
const BOUNDS = { initial: WIDTH, max: 360, min: 140 };
const widthAtom = atom(WIDTH);

/**
 * A box that puts its rail over the content below a width, measured once it
 * is laid out, the way the Files screen and the chats page do: drawn first
 * as if wide, with the rail open beside the content.
 */
function Measured() {
  const ref = useRef<HTMLDivElement>(null);
  const [isNarrow, setNarrow] = useState(false);
  const [isOpenOver, setOpenOver] = useState(false);
  useLayoutEffect(() => {
    setNarrow((ref.current?.offsetWidth ?? 0) < 576);
  }, []);
  return (
    <div className="relative flex h-80 w-100" ref={ref}>
      <StudioSidebarRail
        bounds={BOUNDS}
        isOpen={isNarrow ? isOpenOver : true}
        isOverlay={isNarrow}
        onCollapse={() => {}}
        widthAtom={widthAtom}
      >
        <nav data-testid="places">Places</nav>
      </StudioSidebarRail>
      <button
        className="ml-auto"
        onClick={() => {
          setOpenOver(true);
        }}
        type="button"
      >
        Open
      </button>
    </div>
  );
}

const nextFrame = () =>
  new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));

/** Presses a button from in the page, for a test that reads the slide's first frames: the driver's own press can return after a slide is over. */
function press(button: { element: () => Element }) {
  const element = button.element();
  if (!(element instanceof HTMLElement)) {
    throw new TypeError("no button");
  }
  element.click();
}

function panelX(screen: Awaited<ReturnType<typeof renderInBrowser>>) {
  const panel = screen.getByTestId("places").element().parentElement;
  if (!panel) {
    throw new TypeError("no panel");
  }
  return new DOMMatrix(getComputedStyle(panel).transform).m41;
}

it("starts put away in a box too narrow for it, with no slide", async () => {
  const screen = await renderInBrowser(<Measured />);
  await nextFrame();
  expect(panelX(screen)).toBe(-WIDTH);
});

it("still slides when it opens over the content later", async () => {
  const screen = await renderInBrowser(<Measured />);
  await nextFrame();
  press(screen.getByRole("button", { name: "Open" }));
  await nextFrame();
  await nextFrame();
  const x = panelX(screen);
  expect(x).toBeGreaterThan(-WIDTH);
  expect(x).toBeLessThan(0);
});

/** A rail beside a page that fills the rest of a 600px box, as a side's page fills its frame. */
function BesidePage({ side = "left" }: { side?: "left" | "right" }) {
  const [isOpen, setOpen] = useState(true);
  return (
    <div
      className={
        side === "left"
          ? "relative flex h-80 w-150"
          : "relative flex h-80 w-150 flex-row-reverse"
      }
    >
      <StudioSidebarRail
        bounds={BOUNDS}
        isOpen={isOpen}
        onCollapse={() => {}}
        side={side}
        widthAtom={widthAtom}
      >
        <nav>Places</nav>
      </StudioSidebarRail>
      <div className="flex min-w-0 flex-1" data-testid="frame">
        <div
          className="w-full shrink-0"
          data-testid="page"
          ref={heldThroughSlides}
        >
          <div
            className="mx-auto w-50"
            data-testid="column"
            {...{ [FOLLOWS_SLIDE]: 200 }}
          />
          <div
            className="mx-auto w-full max-w-125"
            data-testid="wide"
            {...{ [FOLLOWS_SLIDE]: 500 }}
          >
            <div
              className="ml-auto w-10"
              data-testid="wide-end"
              {...{ [FOLLOWS_SLIDE]: "end" }}
            />
          </div>
          <div
            className="w-10"
            data-testid="title"
            {...{ [FOLLOWS_SLIDE]: "start" }}
          />
          <div
            className="ml-auto w-10"
            data-testid="corner"
            {...{ [FOLLOWS_SLIDE]: "end" }}
          />
          <div data-testid="list" {...{ [FOLLOWS_SLIDE]: "start" }}>
            <div
              className="ml-auto w-10"
              data-testid="preview"
              {...{ [FOLLOWS_SLIDE]: "end" }}
            />
          </div>
          <div
            data-testid="web"
            {...{ [FOLLOWS_SLIDE]: "start", [WIDEST_THROUGH_SLIDE]: "" }}
          />
        </div>
      </div>
      <button
        className="absolute right-0 bottom-0"
        onClick={() => {
          setOpen(!isOpen);
        }}
        type="button"
      >
        Toggle
      </button>
    </div>
  );
}

async function besidePage(side?: "left" | "right") {
  const screen = await renderInBrowser(<BesidePage {...(side && { side })} />);
  const frame = screen.getByTestId("frame").element();
  const page = screen.getByTestId("page").element();
  if (!(frame instanceof HTMLElement) || !(page instanceof HTMLElement)) {
    throw new TypeError("no page");
  }
  return {
    column: screen.getByTestId("column").element(),
    corner: screen.getByTestId("corner").element(),
    frame,
    list: screen.getByTestId("list").element(),
    page,
    preview: screen.getByTestId("preview").element(),
    title: screen.getByTestId("title").element(),
    web: screen.getByTestId("web").element(),
    wide: screen.getByTestId("wide").element(),
    wideEnd: screen.getByTestId("wide-end").element(),
    toggle: screen.getByRole("button", { name: "Toggle" }),
  };
}

it("lays the page beside it out once through a slide shut", async () => {
  const { frame, page, toggle } = await besidePage();
  const widths: number[] = [];
  const observer = new ResizeObserver(([entry]) => {
    if (entry) {
      widths.push(entry.contentRect.width);
    }
  });
  observer.observe(page);
  await nextFrame();
  await toggle.click();
  await expect
    .poll(() => [frame.offsetWidth, page.style.width])
    .toEqual([600, ""]);
  await nextFrame();
  observer.disconnect();
  expect(widths).toEqual([600 - WIDTH, 600]);
});

it("lets the page go when a drag stops the slide short", async () => {
  const { frame, page, toggle } = await besidePage();
  await toggle.click();
  await expect.poll(() => frame.offsetWidth).toBe(600);
  // Clicked in the page and rendered at once, rather than through the
  // browser's driver, whose answer can come back after the slide has
  // landed: the drag below comes before the slide's first frame.
  flushSync(() => {
    toggle.element().dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(page.style.width).toBe(`${600 - WIDTH}px`);
  document.querySelector("[role=separator]")?.dispatchEvent(
    new PointerEvent("pointerdown", {
      bubbles: true,
      button: 0,
      pointerId: 1,
    }),
  );
  await nextFrame();
  expect(page.style.width).toBe("");
});

const RIGHT_WIDTH = 240;
const rightWidthAtom = atom(RIGHT_WIDTH);

/** A page between two rails that trade places: the left one open, the right one shut, until the button. */
function BetweenRails() {
  const [isLeftOpen, setLeftOpen] = useState(true);
  return (
    <div className="relative flex h-80 w-150">
      <StudioSidebarRail
        bounds={BOUNDS}
        isOpen={isLeftOpen}
        onCollapse={() => {}}
        widthAtom={widthAtom}
      >
        <nav>Places</nav>
      </StudioSidebarRail>
      <div className="flex min-w-0 flex-1 overflow-hidden">
        <div
          className="w-full shrink-0"
          data-testid="page"
          ref={heldThroughSlides}
        />
      </div>
      <StudioSidebarRail
        bounds={{ ...BOUNDS, initial: RIGHT_WIDTH }}
        isOpen={!isLeftOpen}
        onCollapse={() => {}}
        side="right"
        widthAtom={rightWidthAtom}
      >
        <aside>Panel</aside>
      </StudioSidebarRail>
      <button
        className="absolute bottom-0 left-1/2"
        onClick={() => {
          setLeftOpen(false);
        }}
        type="button"
      >
        Trade
      </button>
    </div>
  );
}

it("lays the page out once where two rails trading places leave it", async () => {
  const screen = await renderInBrowser(<BetweenRails />);
  const page = screen.getByTestId("page").element();
  if (!(page instanceof HTMLElement)) {
    throw new TypeError("no page");
  }
  const widths: number[] = [];
  const observer = new ResizeObserver(([entry]) => {
    if (entry) {
      widths.push(entry.contentRect.width);
    }
  });
  observer.observe(page);
  await nextFrame();
  await nextFrame();
  press(screen.getByRole("button", { name: "Trade" }));
  await nextFrame();
  await expect.poll(() => page.style.width).toBe("");
  await nextFrame();
  observer.disconnect();
  expect(widths).toEqual([600 - WIDTH, 600 - RIGHT_WIDTH]);
});

/** A page beside the rail with a page of its own inside it, as a folder stands in a side's page. */
function PageInPage() {
  const [isOpen, setOpen] = useState(true);
  return (
    <div className="relative flex h-80 w-150">
      <StudioSidebarRail
        bounds={BOUNDS}
        isOpen={isOpen}
        onCollapse={() => {}}
        widthAtom={widthAtom}
      >
        <nav>Places</nav>
      </StudioSidebarRail>
      <div className="flex min-w-0 flex-1">
        <div
          className="flex w-full shrink-0"
          data-testid="page"
          ref={heldThroughSlides}
        >
          <div className="flex min-w-0 flex-1">
            <div
              className="w-full shrink-0"
              data-testid="inner"
              ref={heldThroughSlides}
            />
          </div>
        </div>
      </div>
      <button
        className="absolute right-0 bottom-0"
        onClick={() => {
          setOpen(false);
        }}
        type="button"
      >
        Close
      </button>
    </div>
  );
}

it("leaves a page inside a held one to follow it", async () => {
  const screen = await renderInBrowser(<PageInPage />);
  const page = screen.getByTestId("page").element();
  const inner = screen.getByTestId("inner").element();
  if (!(page instanceof HTMLElement) || !(inner instanceof HTMLElement)) {
    throw new TypeError("no page");
  }
  press(screen.getByRole("button", { name: "Close" }));
  await nextFrame();
  expect(page.style.width).toBe("600px");
  expect(inner.style.width).toBe("");
  expect(inner.offsetWidth).toBe(600);
});

/** A page beside the rail which the button takes out of the pages a slide holds, as a tab group going behind another does. */
function PageTakenOut() {
  const [isOpen, setOpen] = useState(true);
  const [isOut, setOut] = useState(false);
  return (
    <div className="relative flex h-80 w-150">
      <StudioSidebarRail
        bounds={BOUNDS}
        isOpen={isOpen}
        onCollapse={() => {}}
        widthAtom={widthAtom}
      >
        <nav>Places</nav>
      </StudioSidebarRail>
      <div className="flex min-w-0 flex-1" data-testid="frame">
        <div
          className="w-full shrink-0"
          data-testid="page"
          ref={isOut ? undefined : heldThroughSlides}
        />
      </div>
      <button
        className="absolute right-0 bottom-0"
        onClick={() => {
          setOpen(false);
        }}
        type="button"
      >
        Close
      </button>
      <button
        className="absolute bottom-0 left-1/2"
        onClick={() => {
          setOut(true);
        }}
        type="button"
      >
        Take out
      </button>
    </div>
  );
}

it("lets go of a page taken out of the hold before the slide lands", async () => {
  const screen = await renderInBrowser(<PageTakenOut />);
  const frame = screen.getByTestId("frame").element();
  const page = screen.getByTestId("page").element();
  if (!(frame instanceof HTMLElement) || !(page instanceof HTMLElement)) {
    throw new TypeError("no page");
  }
  press(screen.getByRole("button", { name: "Close" }));
  await nextFrame();
  expect(page.style.width).toBe("600px");
  await screen.getByRole("button", { name: "Take out" }).click();
  await expect.poll(() => frame.offsetWidth).toBe(600);
  await nextFrame();
  expect([page.style.cssText, frame.style.cssText]).toEqual(["", ""]);
});

/** A page out of sight beside the rail, as a folder in a tab group behind the one up is. */
function PageOutOfSight() {
  const [isOpen, setOpen] = useState(true);
  return (
    <div className="relative flex h-80 w-150">
      <StudioSidebarRail
        bounds={BOUNDS}
        isOpen={isOpen}
        onCollapse={() => {}}
        widthAtom={widthAtom}
      >
        <nav>Places</nav>
      </StudioSidebarRail>
      <div className="flex min-w-0 flex-1 [content-visibility:hidden]">
        <div className="flex min-w-0 flex-1">
          <div
            className="w-full shrink-0"
            data-testid="page"
            ref={heldThroughSlides}
          />
        </div>
      </div>
      <button
        className="absolute right-0 bottom-0"
        onClick={() => {
          setOpen(false);
        }}
        type="button"
      >
        Close
      </button>
    </div>
  );
}

it("leaves a page out of sight alone", async () => {
  const screen = await renderInBrowser(<PageOutOfSight />);
  const page = screen.getByTestId("page").element();
  if (!(page instanceof HTMLElement)) {
    throw new TypeError("no page");
  }
  press(screen.getByRole("button", { name: "Close" }));
  await nextFrame();
  expect(page.style.width).toBe("");
});

/** A page beside the rail with a rail and a page of its own inside it, as a folder stands beside its places in a side's page. */
function RailInPage() {
  const [isOpen, setOpen] = useState(true);
  const [isInnerOpen, setInnerOpen] = useState(true);
  return (
    <div className="relative flex h-80 w-150">
      <StudioSidebarRail
        bounds={BOUNDS}
        isOpen={isOpen}
        onCollapse={() => {}}
        widthAtom={widthAtom}
      >
        <nav>Sidebar</nav>
      </StudioSidebarRail>
      <div className="flex min-w-0 flex-1">
        <div className="flex w-full shrink-0" ref={heldThroughSlides}>
          <StudioSidebarRail
            bounds={{ ...BOUNDS, initial: RIGHT_WIDTH }}
            isOpen={isInnerOpen}
            onCollapse={() => {}}
            widthAtom={rightWidthAtom}
          >
            <nav>Places</nav>
          </StudioSidebarRail>
          <div className="flex min-w-0 flex-1">
            <div
              className="w-full shrink-0"
              data-testid="inner"
              ref={heldThroughSlides}
            />
          </div>
        </div>
      </div>
      <button
        className="absolute right-0 bottom-0"
        onClick={() => {
          setInnerOpen(false);
        }}
        type="button"
      >
        Close places
      </button>
      <button
        className="absolute bottom-0 left-1/2"
        onClick={() => {
          setOpen(false);
        }}
        type="button"
      >
        Close sidebar
      </button>
    </div>
  );
}

it("moves a page held inside another to where both slides leave it", async () => {
  const screen = await renderInBrowser(<RailInPage />);
  const inner = screen.getByTestId("inner").element();
  if (!(inner instanceof HTMLElement)) {
    throw new TypeError("no page");
  }
  const places = screen.getByRole("button", { name: "Close places" }).element();
  const sidebar = screen
    .getByRole("button", { name: "Close sidebar" })
    .element();
  onTestFinished(() => {
    MotionGlobalConfig.useManualTiming = false;
  });
  MotionGlobalConfig.useManualTiming = true;
  flushSync(() => {
    places.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(inner.style.width).toBe(`${600 - WIDTH}px`);
  flushSync(() => {
    sidebar.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(inner.style.width).toBe("600px");
  MotionGlobalConfig.useManualTiming = false;
  await expect.poll(() => inner.style.width).toBe("");
});

it.each(["left", "right"] as const)(
  "keeps a centered column and what stands at both edges in their places in the frame through a slide of a rail at the %s",
  async (side) => {
    const {
      column,
      corner,
      frame,
      list,
      page,
      preview,
      title,
      toggle,
      wide,
      wideEnd,
    } = await besidePage(side);
    await nextFrame();
    await nextFrame();
    /** How far each is from its place, on each frame the slide draws. */
    const strays: number[] = [];
    // Told after the hold's own observer, so it reads the frame as drawn.
    const observer = new ResizeObserver(() => {
      const box = frame.getBoundingClientRect();
      const columnBox = column.getBoundingClientRect();
      strays.push(
        Math.abs((columnBox.left + columnBox.right - box.left - box.right) / 2),
        Math.abs(corner.getBoundingClientRect().right - box.right),
        Math.abs(title.getBoundingClientRect().left - box.left),
        // The preview is in the list, and each keeps to its own edge.
        Math.abs(list.getBoundingClientRect().left - box.left),
        Math.abs(preview.getBoundingClientRect().right - box.right),
        // Wider than the frame at its narrowest, it starts at its edge.
        box.left - wide.getBoundingClientRect().left,
        // At the right of that column, which fills the frame until it is
        // at its widest.
        Math.abs(
          wideEnd.getBoundingClientRect().right -
            (box.left + (box.width + Math.min(box.width, 500)) / 2),
        ),
      );
    });
    observer.observe(frame);
    for (const room of [600, 600 - WIDTH]) {
      await toggle.click();
      await expect
        .poll(() => [frame.offsetWidth, page.style.width])
        .toEqual([room, ""]);
    }
    observer.disconnect();
    expect(strays.length).toBeGreaterThan(20);
    expect(Math.max(...strays)).toBeLessThan(1);
    expect(column.getAttribute("style")).toBe("");
  },
);

it.each(["left", "right"] as const)(
  "fills the frame with a web page at one width, from its left edge, through a slide of a rail at the %s",
  async (side) => {
    const { frame, page, toggle, web } = await besidePage(side);
    await nextFrame();
    await nextFrame();
    const strays: number[] = [];
    const widths = new Set<number>();
    const observer = new ResizeObserver(() => {
      if (page.style.width === "") {
        return;
      }
      const box = web.getBoundingClientRect();
      strays.push(Math.abs(box.left - frame.getBoundingClientRect().left));
      widths.add(box.width);
    });
    observer.observe(frame);
    for (const room of [600, 600 - WIDTH]) {
      await toggle.click();
      await expect
        .poll(() => [frame.offsetWidth, page.style.width])
        .toEqual([room, ""]);
      expect(web.getBoundingClientRect().width).toBe(room);
    }
    // Turned back before it lands, from the frame at its widest.
    await toggle.click();
    await expect.poll(() => page.style.width).toBe("");
    await toggle.click();
    await nextFrame();
    await toggle.click();
    await expect
      .poll(() => [frame.offsetWidth, page.style.width])
      .toEqual([600, ""]);
    observer.disconnect();
    expect(strays.length).toBeGreaterThan(20);
    expect(Math.max(...strays)).toBeLessThan(1);
    expect([...widths]).toEqual([600]);
  },
);

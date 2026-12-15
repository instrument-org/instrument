import { render } from "@testing-library/react";
import { browserTargetOf, StoreId } from "@instrument-org/workspace/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { setPaintHost, showOverSlot } from "@/client/lib/browser-pool";

import { useBrowserSlot } from "./use-browser-slot";

vi.mock("@/client/lib/browser-pool", () => ({
  setPaintHost: vi.fn(),
  showOverSlot: vi.fn(),
}));
vi.mock("@/client/rpc/client", () => ({
  rpcClient: {
    browser: { setEmulatedDevice: { call: vi.fn(() => Promise.resolve()) } },
  },
}));

const targetId = browserTargetOf(StoreId.newTabId());

function Slot({ relayoutKey }: { relayoutKey?: string }) {
  const ref = useBrowserSlot({
    active: true,
    hasLoadError: false,
    isVisible: true,
    relayoutKey,
    targetId,
  });
  return <div data-testid="slot" ref={ref} />;
}

const lastShownX = () => vi.mocked(showOverSlot).mock.lastCall?.[1].x;

// What the slot's position observer sees, sent to the one watching now: it
// is made again each time the slot moves.
let seeMove: () => void = () => undefined;
// A change of the slot's size, as its resize observer reports it.
let seeResize: () => void = () => undefined;

beforeEach(() => {
  seeMove = () => undefined;
  seeResize = () => undefined;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(
        callback: (entries: { intersectionRatio: number }[]) => void,
      ) {
        seeMove = () => {
          callback([{ intersectionRatio: 1 }]);
        };
      }
      disconnect() {}
      observe() {}
    },
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        seeResize = callback;
      }
      disconnect() {}
      observe() {}
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("follows the slot when it moves without resizing", () => {
  let x = 1064;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(x, 0, 728, 752),
  );
  render(<Slot />);
  expect(lastShownX()).toBe(1064);

  // A tab moved to the other side of its group: the slot moves, and its
  // size stays as it was.
  x = 328;
  seeMove();
  expect(lastShownX()).toBe(328);
});

it("follows a slot first measured with no size once it has one", () => {
  // A page brought up while the window's page waits in its hidden holder:
  // the slot has no size until the page is drawn in a side.
  let rect = new DOMRect(0, 0, 0, 0);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    () => rect,
  );
  render(<Slot />);
  rect = new DOMRect(328, 0, 628, 752);
  seeResize();
  expect(lastShownX()).toBe(328);

  // Moved to the other side of its group, at the same size.
  rect = new DOMRect(964, 0, 628, 752);
  seeMove();
  expect(lastShownX()).toBe(964);
});

it("follows a scroll of a box around the slot", () => {
  let x = 776;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(x, 0, 440, 752),
  );
  const { container } = render(<Slot />);

  x = 626;
  container.dispatchEvent(new Event("scroll"));
  expect(lastShownX()).toBe(626);
});

it("cuts the guest to every clipping box around the slot at once", () => {
  // A frame holding the page's height, as wide as the page, inside the one
  // holding its width, which a rail's slide has narrowed.
  const boxes: Record<string, DOMRect> = {
    height: new DOMRect(464, 80, 768, 728),
    slot: new DOMRect(464, 80, 768, 728),
    width: new DOMRect(600, 48, 632, 760),
  };
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      return boxes[this.dataset.testid ?? ""] ?? new DOMRect();
    },
  );
  render(
    <div data-guest-clip="" data-testid="width">
      <div data-guest-clip="" data-testid="height">
        <Slot />
      </div>
    </div>,
  );
  expect(vi.mocked(showOverSlot).mock.lastCall?.[6]).toEqual({
    height: 728,
    width: 632,
    x: 600,
    y: 80,
  });
});

it("tells the pool only of moves", () => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(377, 0, 855, 752),
  );
  render(<Slot />);
  seeMove();
  document.dispatchEvent(new Event("scroll"));
  expect(showOverSlot).toHaveBeenCalledTimes(1);
});

it("lets presses through to the page only while its slot takes them", async () => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(377, 0, 855, 752),
  );
  render(<Slot />);
  const takesPointer = () => vi.mocked(showOverSlot).mock.lastCall?.[8];
  expect(takesPointer()).toBe(true);
  // What a modal menu does to everything beneath it while it is open.
  document.body.style.pointerEvents = "none";
  await vi.waitFor(() => {
    expect(takesPointer()).toBe(false);
  });
  document.body.style.pointerEvents = "";
  await vi.waitFor(() => {
    expect(takesPointer()).toBe(true);
  });
});

it("lets presses through again once a held tab is let go", async () => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(377, 0, 855, 752),
  );
  // What a tab or gutter held by the pointer does to the window's pages.
  const style = document.createElement("style");
  style.textContent = "[data-tab-held] body { pointer-events: none; }";
  document.head.append(style);
  document.documentElement.toggleAttribute("data-tab-held", true);
  render(<Slot />);
  const takesPointer = () => vi.mocked(showOverSlot).mock.lastCall?.[8];
  expect(takesPointer()).toBe(false);
  document.documentElement.removeAttribute("data-tab-held");
  await vi.waitFor(() => {
    expect(takesPointer()).toBe(true);
  });
  style.remove();
});

it("keeps showing the page while its slot is placed again on every frame of a slide", () => {
  let x = 377;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(x, 0, 855, 752),
  );
  const { rerender } = render(<Slot relayoutKey="group:1200" />);
  // The row's width, as the sidebar sliding shut changes it each frame.
  for (const width of [1210, 1230, 1260]) {
    x += 10;
    rerender(<Slot relayoutKey={`group:${width}`} />);
  }
  expect(setPaintHost).not.toHaveBeenCalled();
  expect(lastShownX()).toBe(407);
});

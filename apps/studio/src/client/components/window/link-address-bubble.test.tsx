import {
  type BrowserTargetId,
  browserTargetOf,
  StoreId,
} from "@instrument-org/workspace/client";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LinkAddressBubble, shownAddressOf } from "./link-address-bubble";

const TARGET = browserTargetOf(StoreId.newTabId());

const { pointers, useGuest, useGuestShown } = vi.hoisted(() => {
  // The pointer events main sends, pushed by a test as it needs them.
  const queue: { targetId: string; x: number; y: number }[] = [];
  let wake: (() => void) | undefined;
  return {
    pointers: {
      push(event: { targetId: string; x: number; y: number }) {
        queue.push(event);
        wake?.();
      },
      async *stream(signal: AbortSignal | undefined) {
        while (!signal?.aborted) {
          const next = queue.shift();
          if (next) {
            yield next;
          } else {
            await new Promise<void>((resolve) => {
              wake = resolve;
            });
          }
        }
      },
    },
    useGuest: vi.fn(),
    useGuestShown: vi.fn(),
  };
});

vi.mock("@/client/hooks/use-browser-targets", () => ({
  useGuest,
  useGuestShown,
}));
vi.mock("@/client/lib/browser-pool", () => ({
  overPageOf: () => document.body,
  subscribeAttachedTargets: () => () => {},
  pagePointInWindow: (_targetId: string, point: { x: number; y: number }) =>
    point,
}));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    browser: {
      events: {
        linkPointer: {
          call: (_input: unknown, options?: { signal?: AbortSignal }) =>
            Promise.resolve(pointers.stream(options?.signal)),
        },
      },
    },
  }),
}));

/** A stand-in guest whose page the test says the pointer is on a link of. */
function fakeGuest(targetId: BrowserTargetId = TARGET) {
  const events = new EventTarget();
  return {
    on: (event: string, listener: (event: { url?: string }) => void) => {
      const relay = (fired: Event) => {
        listener((fired as CustomEvent<{ url?: string }>).detail);
      };
      events.addEventListener(event, relay);
      return () => {
        events.removeEventListener(event, relay);
      };
    },
    point(url: string) {
      act(() => {
        events.dispatchEvent(
          new CustomEvent("update-target-url", { detail: { url } }),
        );
      });
    },
    targetId,
  };
}

/** The bubble's words and the corner it stands in; null while none shows. */
function bubble() {
  const element = document.querySelector<HTMLElement>("[data-link-address]");
  return element
    ? {
        corner: element.className.includes("right-0") ? "right" : "left",
        text: element.textContent,
      }
    : null;
}

beforeEach(() => {
  vi.useFakeTimers();
  useGuest.mockReset();
  useGuestShown.mockReset().mockReturnValue(true);
  // A page 800 by 600 at the window's corner, and a bubble 200 by 20.
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    function (this: Element) {
      const [width, height] =
        this instanceof HTMLElement && "linkAddress" in this.dataset
          ? [200, 20]
          : [800, 600];
      return DOMRect.fromRect({ height, width, x: 0, y: 0 });
    },
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("shownAddressOf", () => {
  it("drops a web address's scheme and says when it leaves the page's site", () => {
    const shown = (href: string, page: string) => {
      const { host, offSite, path } = shownAddressOf(href, page);
      return `${host} | ${path}${offSite ? " (off site)" : ""}`;
    };
    expect([
      shown(
        "https://www.example.com/recipes/pears.html",
        "https://example.com/",
      ),
      shown(
        "https://shop.example.com/pears?sort=price",
        "https://example.com/",
      ),
      shown("https://www.other.org/reports/2027.pdf", "https://example.com/"),
      shown("https://example.com/", "https://example.com/a"),
      shown("https://example.com/caf%C3%A9", "https://example.com/"),
      shown("https://example.com/page", "file:///notes/page.html"),
      shown("mailto:someone@example.com", "https://example.com/"),
      shown("file:///notes/other.html", "file:///notes/page.html"),
    ]).toMatchInlineSnapshot(`
      [
        "example.com | /recipes/pears.html",
        "shop.example.com | /pears?sort=price",
        "other.org | /reports/2027.pdf (off site)",
        "example.com | ",
        "example.com | /café",
        "example.com | /page (off site)",
        " | mailto:someone@example.com",
        " | file:///notes/other.html",
      ]
    `);
  });
});

describe("LinkAddressBubble", () => {
  it("shows a link's address once the pointer rests, and goes the moment it leaves", () => {
    const guest = fakeGuest();
    useGuest.mockReturnValue(guest);
    render(
      <div>
        <LinkAddressBubble pageUrl="https://example.com/" targetId={TARGET} />
      </div>,
    );

    guest.point("https://example.com/pears.html");
    expect(bubble()).toBeNull();
    act(() => {
      vi.advanceTimersByTime(80);
    });
    expect(bubble()).toEqual({
      corner: "left",
      text: "example.com/pears.html",
    });

    // Onto the next link with no wait, the bubble already being up.
    guest.point("https://other.org/");
    expect(bubble()?.text).toBe("other.org");

    guest.point("");
    expect(bubble()).toBeNull();

    // Passing over a link on the way elsewhere shows nothing.
    guest.point("https://example.com/passing");
    act(() => {
      vi.advanceTimersByTime(40);
    });
    guest.point("");
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(bubble()).toBeNull();
  });

  it("moves to the bottom-right while the pointer is near the bottom-left", async () => {
    const guest = fakeGuest();
    useGuest.mockReturnValue(guest);
    render(
      <div>
        <LinkAddressBubble pageUrl="https://example.com/" targetId={TARGET} />
      </div>,
    );
    guest.point("https://example.com/desserts");
    act(() => {
      vi.advanceTimersByTime(80);
    });

    const pointAt = async (x: number, y: number) => {
      await act(async () => {
        pointers.push({ targetId: TARGET, x, y });
        await vi.advanceTimersByTimeAsync(0);
      });
    };
    await pointAt(100, 590);
    expect(bubble()?.corner).toBe("right");
    await pointAt(400, 590);
    expect(bubble()?.corner).toBe("left");
    await pointAt(100, 300);
    expect(bubble()?.corner).toBe("left");
    // Another page's pointer says nothing of this one.
    await pointAt(100, 590);
    expect(bubble()?.corner).toBe("right");
    pointers.push({
      targetId: browserTargetOf(StoreId.newTabId()),
      x: 400,
      y: 590,
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(bubble()?.corner).toBe("right");
  });

  it("goes with a page that leaves the screen, and stays gone when it is back", () => {
    const guest = fakeGuest();
    useGuest.mockReturnValue(guest);
    // A tab out of sight stays mounted, and its page says nothing more.
    const bubbleOf = (isShown: boolean) => {
      useGuestShown.mockReturnValue(isShown);
      return (
        <LinkAddressBubble
          pageUrl={`https://example.com/?shown=${isShown}`}
          targetId={TARGET}
        />
      );
    };
    const { rerender } = render(bubbleOf(true));
    guest.point("https://other.org/pears");
    act(() => {
      vi.advanceTimersByTime(80);
    });
    expect(bubble()?.text).toBe("other.org/pears");

    rerender(bubbleOf(false));
    expect(bubble()).toBeNull();

    rerender(bubbleOf(true));
    expect(bubble()).toBeNull();
    guest.point("https://other.org/plums");
    act(() => {
      vi.advanceTimersByTime(80);
    });
    expect(bubble()?.text).toBe("other.org/plums");
  });

  it("shows nothing for a page with no guest", () => {
    useGuest.mockReturnValue(null);
    render(
      <LinkAddressBubble pageUrl="https://example.com/" targetId={TARGET} />,
    );
    expect(screen.queryByText(/example/)).toBeNull();
  });
});

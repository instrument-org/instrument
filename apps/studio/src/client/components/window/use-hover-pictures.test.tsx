import { renderWithProviders } from "@/tests/render";
import { browserTargetOf, StoreId } from "@instrument-org/workspace/client";
import { act } from "@testing-library/react";
import { atom } from "jotai";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ReturningPagePicture } from "./returning-page-picture";
import { useHoverPictures } from "./use-hover-pictures";

const take = vi.hoisted(() => vi.fn((_: unknown) => Promise.resolve(null)));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    tabPictures: { take: { call: take } },
  }),
}));
vi.mock("./window-tabs", () => ({
  groupOnScreenAtom: atom("g"),
  windowTabsAtom: atom({
    activeByGroup: { g: "a" },
    tabs: [
      {
        group: "g",
        id: "a",
        kind: "page",
        openedAt: 0,
        url: "https://plans.example/",
      },
      { group: "g", href: "/settings", id: "b", kind: "screen" },
      {
        group: "g",
        id: "c",
        kind: "page",
        openedAt: 0,
        url: "https://behind.example/",
      },
    ],
  }),
}));

const target = browserTargetOf(StoreId.newTabId());

function Window({ isReturning }: { isReturning: boolean }) {
  useHoverPictures();
  return (
    <div>
      <div data-group-up="">
        <div data-group-sides="">
          <div data-group-side="" data-tab-up="a">
            <div data-side-page="">
              <img alt="" data-page-picture="https://card.example/" />
              {isReturning && (
                <ReturningPagePicture
                  isLeaving
                  targetId={target}
                  url="app://picture.jpg"
                />
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  // jsdom lays nothing out.
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 800, 600),
  );
});
afterEach(() => {
  take.mockClear();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("takes no picture while a returning page's own stands in for it", () => {
  const { rerender } = renderWithProviders(<Window isReturning />);
  act(() => {
    vi.advanceTimersByTime(1500);
  });
  expect(take).not.toHaveBeenCalled();
  rerender(<Window isReturning={false} />);
  act(() => {
    vi.advanceTimersByTime(1000);
  });
  expect(take).toHaveBeenCalledTimes(1);
});

it("says every site seen in a picture: a tab behind the one up, whose title a strip shows, and a card's page", () => {
  renderWithProviders(<Window isReturning={false} />);
  act(() => {
    vi.advanceTimersByTime(1000);
  });
  const own = "https://plans.example/";
  const card = "https://card.example/";
  expect(take).toHaveBeenCalledWith({
    parts: [
      expect.objectContaining({
        key: "group:g",
        pages: [own, "https://behind.example/", card],
      }),
      expect.objectContaining({ key: "tab:a", pages: [own, card] }),
    ],
  });
});

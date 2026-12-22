import { renderWithProviders } from "@/tests/render";
import { browserTargetOf, StoreId } from "@instrument-org/workspace/client";
import { act } from "@testing-library/react";
import { atom } from "jotai";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ReturningPagePicture } from "./returning-page-picture";
import { useHoverPictures } from "./use-hover-pictures";

const take = vi.hoisted(() => vi.fn(() => Promise.resolve(null)));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    hoverPictures: { take: { call: take } },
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

import { renderWithProviders } from "@/tests/render";
import { browserTargetOf, StoreId } from "@instrument-org/workspace/client";
import { act } from "@testing-library/react";
import { atom } from "jotai";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { holdPageWidths } from "@/client/lib/page-width-hold";

import { ReturningPagePicture } from "./returning-page-picture";
import { useHoverPictures } from "./use-hover-pictures";

const take = vi.hoisted(() =>
  vi.fn((_: unknown): Promise<null | number> => Promise.resolve(null)),
);
const keep = vi.hoisted(() => vi.fn((_: unknown) => Promise.resolve([])));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    tabPictures: { keep: { call: keep }, take: { call: take } },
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
  keep.mockClear();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("takes no picture while a returning page's own stands in for it", async () => {
  const { rerender } = renderWithProviders(<Window isReturning />);
  await act(() => vi.advanceTimersByTimeAsync(1500));
  expect(take).not.toHaveBeenCalled();
  rerender(<Window isReturning={false} />);
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(take).toHaveBeenCalledTimes(1);
});

it("says every site seen in a picture: a tab behind the one up, whose title a strip shows, and a card's page", async () => {
  renderWithProviders(<Window isReturning={false} />);
  await act(() => vi.advanceTimersByTimeAsync(1000));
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

/** A rail beginning to slide, as the sidebar does; returns what lands it. */
function slide() {
  return holdPageWidths(() => () => undefined, "left", document.body);
}

it("takes no picture while a rail slides, and takes it once the slide has landed", async () => {
  renderWithProviders(<Window isReturning={false} />);
  const land = slide();
  await act(() => vi.advanceTimersByTimeAsync(1500));
  expect(take).not.toHaveBeenCalled();
  land();
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(take).toHaveBeenCalledTimes(1);
});

it("drops a picture a rail slid during, even one that had landed by the time the frame came, and takes another", async () => {
  let answer: (id: number) => void = () => undefined;
  take.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        answer = resolve;
      }),
  );
  take.mockImplementationOnce(() => Promise.resolve(2));
  renderWithProviders(<Window isReturning={false} />);
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(take).toHaveBeenCalledTimes(1);
  slide()();
  answer(1);
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(keep).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(keep.mock.calls).toEqual([[{ id: 2 }]]);
});

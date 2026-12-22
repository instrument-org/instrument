import { renderWithProviders } from "@/tests/render";
import { browserTargetOf, StoreId } from "@instrument-org/workspace/client";
import { act } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { tabPicturesAtom } from "./tab-pictures";
import { tabPictureKey } from "@/shared/tab-pictures";
import {
  ReturningPagePicture,
  useReturningPage,
} from "./returning-page-picture";

const pages = vi.hoisted(() => ({
  drawn: false,
  listeners: new Set<() => void>(),
}));
vi.mock("@/client/lib/browser-pool", () => ({
  hasDrawnPage: () => pages.drawn,
  overPageOf: () => null,
  subscribeAttachedTargets: () => () => undefined,
  subscribeDrawnPages: (listener: () => void) => {
    pages.listeners.add(listener);
    return () => pages.listeners.delete(listener);
  },
}));

const URL_WAS = "https://plans.example/";
const id = StoreId.newTabId();
const usual = {
  guestUrl: null as null | string,
  hasNotice: false,
  isUp: true,
  url: URL_WAS,
};

function Panel({ url, ...facts }: typeof usual) {
  const targetId = browserTargetOf(id);
  const returning = useReturningPage({
    ...facts,
    tab: { group: "g", id, kind: "page", openedAt: 0, url },
    targetId,
  });
  return (
    <div data-side-page="0">
      {returning && <ReturningPagePicture {...returning} targetId={targetId} />}
    </div>
  );
}

const picture = () => document.querySelector("[data-returning-page]");
/** What there is of the picture: at full strength, fading, or gone. */
const look = () =>
  picture() ? (picture()?.matches(".opacity-0") ? "leaving" : "up") : "gone";
const wait = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};
const setDrawn = (drawn: boolean) => {
  act(() => {
    pages.drawn = drawn;
    for (const listener of pages.listeners) {
      listener();
    }
  });
};

function show(facts: Partial<typeof usual> = {}, shows = URL_WAS) {
  const { rerender, store } = renderWithProviders(<></>);
  store.set(
    tabPicturesAtom,
    new Map([
      [tabPictureKey(id), { at: 1, ratio: 1, shows, url: "app://picture.jpg" }],
    ]),
  );
  const render = (next: Partial<typeof usual>) => {
    rerender(<Panel {...usual} {...facts} {...next} />);
  };
  render({});
  return render;
}

beforeEach(() => {
  vi.useFakeTimers();
  pages.drawn = false;
});
afterEach(() => {
  vi.useRealTimers();
});

it("fills the wait until the page draws, then fades", () => {
  const render = show();
  expect(look()).toBe("up");
  render({ guestUrl: URL_WAS });
  wait(1400);
  expect(look()).toBe("up");
  setDrawn(true);
  expect(look()).toBe("leaving");
  wait(180);
  expect(look()).toBe("gone");
});

it("goes after 3 seconds and stays gone while the page is still loading", () => {
  show();
  wait(2999);
  expect(look()).toBe("up");
  wait(1);
  expect(look()).toBe("leaving");
  wait(180);
  expect(look()).toBe("gone");
  wait(10_000);
  expect(look()).toBe("gone");
});

it.each([
  ["a notice comes up", { hasNotice: true }],
  ["the tab is put away", { isUp: false }],
  ["the tab is sent elsewhere", { url: "https://other.example/" }],
  ["the guest goes elsewhere", { guestUrl: "https://other.example/" }],
])("goes at once when %s", (_when, facts) => {
  const render = show();
  expect(look()).toBe("up");
  render(facts);
  expect(look()).toBe("gone");
});

it("goes at once when a notice comes up as it fades", () => {
  const render = show();
  setDrawn(true);
  expect(look()).toBe("leaving");
  render({ hasNotice: true });
  expect(look()).toBe("gone");
});

it("shows nothing over a page that has drawn, until its guest is made again", () => {
  pages.drawn = true;
  show();
  expect(look()).toBe("gone");
  setDrawn(false);
  expect(look()).toBe("up");
});

it("puts the picture where the side is, whose address row it has at its top", () => {
  const rects = vi
    .spyOn(Element.prototype, "getBoundingClientRect")
    .mockImplementation(function (this: Element) {
      return this.matches("[data-side-page]")
        ? new DOMRect(300, 40, 900, 720)
        : new DOMRect(300, 80, 900, 680);
    });
  show();
  const box = picture()?.querySelector("img")?.parentElement?.style;
  expect([box?.top, box?.bottom, box?.left, box?.right]).toEqual([
    "-40px",
    "0px",
    "0px",
    "0px",
  ]);
  rects.mockRestore();
});

it("shows nothing for a picture of another address", () => {
  show({}, "https://plans.example/old");
  expect(look()).toBe("gone");
});

it("is nothing to assistive technology or the pointer", () => {
  show();
  expect(picture()?.getAttribute("aria-hidden")).toBe("true");
  expect(picture()?.classList).toContain("pointer-events-none");
});

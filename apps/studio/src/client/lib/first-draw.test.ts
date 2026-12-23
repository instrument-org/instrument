import { PAGE_DRAWN_CHANNEL } from "@/shared/browser-guest-channels";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { onFirstDraw } from "./first-draw";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function guestWatched() {
  const guest = new EventTarget();
  const drew = vi.fn();
  onFirstDraw(guest, drew);
  const fire = (type: string, fields: object = {}) => {
    guest.dispatchEvent(Object.assign(new Event(type), fields));
  };
  // Every guest is made on a blank document, which loads first.
  fire("did-navigate", { url: "about:blank" });
  fire("did-stop-loading");
  return { drew, fire };
}

it("says the page drew when the page does, not as it commits", () => {
  const { drew, fire } = guestWatched();
  fire("did-navigate", { url: "https://example.com/" });
  vi.advanceTimersByTime(10_000);
  expect(drew).not.toHaveBeenCalled();
  fire("ipc-message", { args: [], channel: "page-layer" });
  expect(drew).not.toHaveBeenCalled();
  fire("ipc-message", { args: [], channel: PAGE_DRAWN_CHANNEL });
  fire("did-stop-loading");
  vi.advanceTimersByTime(10_000);
  expect(drew).toHaveBeenCalledTimes(1);
});

it("gives a page that loaded with nothing to see a moment to draw", () => {
  const { drew, fire } = guestWatched();
  fire("did-navigate", { url: "https://example.com/" });
  fire("did-stop-loading");
  vi.advanceTimersByTime(499);
  expect(drew).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(drew).toHaveBeenCalledTimes(1);
});

it("ends with a load that failed, and not with a frame's", () => {
  const { drew, fire } = guestWatched();
  fire("did-fail-load", { errorCode: -105, isMainFrame: false });
  expect(drew).not.toHaveBeenCalled();
  fire("did-fail-load", { errorCode: -105, isMainFrame: true });
  expect(drew).toHaveBeenCalledTimes(1);
});

it("ends as the guest is sent elsewhere before it drew, not as it loads the same page again", () => {
  const { drew, fire } = guestWatched();
  const start = (url: string, isMainFrame = true) => {
    fire("did-start-navigation", { isInPlace: false, isMainFrame, url });
  };
  start("about:blank");
  start("https://example.com/");
  start("https://ads.example/", false);
  start("https://example.com/");
  expect(drew).not.toHaveBeenCalled();
  start("https://other.example/");
  expect(drew).toHaveBeenCalledTimes(1);
});

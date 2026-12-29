import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { createMissedPresses } from "./missed-presses";
import { holdPointerFromPages } from "./page-pointer";

const { noteMissedPress } = vi.hoisted(() => ({
  noteMissedPress: vi.fn(() => Promise.resolve()),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    window: { noteMissedPress: { call: noteMissedPress } },
  }),
}));

let controller: AbortController;
let give: (x: number, y: number) => void;
let under: Element;

beforeEach(() => {
  vi.useFakeTimers();
  controller = new AbortController();
  const missed = createMissedPresses(controller.signal);
  give = (x, y) => {
    missed({
      at: Date.now(),
      isFront: true,
      view: "View",
      x,
      y,
    });
    vi.advanceTimersByTime(500);
  };
  under = document.createElement("button");
  document.body.append(under);
  // The test's document has no layout to find an element by.
  document.elementFromPoint = () => under;
});

afterEach(() => {
  controller.abort();
  vi.useRealTimers();
  noteMissedPress.mockClear();
  document.body.replaceChildren();
  document.body.style.pointerEvents = "";
});

const hear = (x: number, y: number) =>
  under.dispatchEvent(
    new MouseEvent("pointerdown", { bubbles: true, clientX: x, clientY: y }),
  );

it("tells a press on a control the window never heard, and none it heard", () => {
  hear(20, 30);
  give(20, 30);
  expect(noteMissedPress).not.toHaveBeenCalled();

  give(120, 30);
  expect(noteMissedPress).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      offBy: "nothing",
      on: "button",
      wasHeard: false,
    }),
  );
});

it("leaves out a press on empty ground, which moves the window", () => {
  under = document.createElement("div");
  document.body.append(under);
  give(20, 30);
  expect(noteMissedPress).not.toHaveBeenCalled();
});

it("tells a press heard with a drag's hold left on, and none that starts one", () => {
  hear(20, 30);
  const letGo = holdPointerFromPages("tab-held");
  give(20, 30);
  expect(noteMissedPress).not.toHaveBeenCalled();

  hear(20, 30);
  give(20, 30);
  letGo();
  expect(noteMissedPress).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ offBy: "held", wasHeard: true }),
  );
});

it("tells a modal layer's lock left on with nothing open", () => {
  document.body.style.pointerEvents = "none";
  hear(20, 30);
  give(20, 30);
  expect(noteMissedPress).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ offBy: "leftover", wasHeard: true }),
  );
});

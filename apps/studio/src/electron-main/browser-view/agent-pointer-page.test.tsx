import type {
  AbsolutePath,
  BrowserTargetId,
} from "@instrument-org/workspace/electron";
import type { WebContents } from "electron";

import { browserTargetOf, StoreId } from "@instrument-org/workspace/electron";
import { runInThisContext } from "node:vm";
import { afterEach, expect, it, vi } from "vitest";

import { showAgentCommand } from "./agent-pointer";
import { createEntry } from "./entry";

vi.mock("@/electron-main/stores/workspace/window-state", () => ({
  getAppZoom: () => 1,
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  Reflect.deleteProperty(globalThis, "__instrumentAgentPointer");
});

/**
 * Runs the pointer's own page script in this document, its frames drawn by
 * hand, and gives the dart's scale after each.
 */
function drawPointer() {
  vi.useFakeTimers();
  let now = 1000;
  let next: FrameRequestCallback | undefined;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    next = callback;
    return 1;
  });
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  // jsdom has no animations, which the press's ring is.
  Object.assign(Element.prototype, { animate: () => ({ cancel: () => {} }) });

  let shadow: ShadowRoot | undefined;
  const attach = Element.prototype.attachShadow;
  vi.spyOn(Element.prototype, "attachShadow").mockImplementation(
    function (this: Element, init) {
      shadow = attach.call(this, init);
      return shadow;
    },
  );

  const entry = createEntry({
    hostId: 1,
    partitionDir: "/tmp/partition" as AbsolutePath,
    targetId: browserTargetOf(StoreId.newTabId()) as BrowserTargetId,
  });
  // The press waits for the page to draw it only in a tab a slot shows.
  entry.shown = true;
  // Cast: only the members the pointer touches are faked.
  entry.webContents = {
    executeJavaScriptInIsolatedWorld: (
      _world: number,
      [script]: { code: string }[],
    ) => Promise.resolve(runInThisContext(script?.code ?? "")),
    getZoomFactor: () => 1,
    isDestroyed: () => false,
  } as unknown as WebContents;

  const press = () =>
    showAgentCommand(
      entry,
      "Input.dispatchMouseEvent",
      { type: "mousePressed", x: 100, y: 100 },
      undefined,
    );
  const frame = (ms: number) => {
    now += ms;
    const draw = next;
    next = undefined;
    draw?.(now);
    const pose = shadow?.querySelector("svg")?.parentElement;
    return Number(/scale\((.+)\)/.exec(pose?.style.transform ?? "")?.[1]);
  };
  return { frame, press };
}

it.each([17, 50, 400])(
  "keeps the dart its own size on a page that draws a frame every %i ms",
  async (ms) => {
    const { frame, press } = drawPointer();
    await press();
    const scales = Array.from({ length: 100 }, () => frame(ms));
    expect(Math.max(...scales.map(Math.abs))).toBeLessThan(1.2);
    // Pressed, the dart rests squeezed.
    expect(scales.at(-1)).toBeCloseTo(0.82, 2);
  },
);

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

vi.mock("@instrument-org/workspace/electron", async (original) => ({
  ...(await original()),
  isDrivenByWorkingAgent: () => Promise.resolve(true),
}));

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
 * hand, and gives the dart's scale after each. `idling` counts the glint and
 * the endless float running on the dart, and `dart` reads where it is and
 * whether it shows.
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
  const idling = { floats: 0, glints: 0 };
  Object.assign(Element.prototype, {
    animate(
      this: Element,
      frames: Keyframe[],
      { iterations }: KeyframeAnimationOptions,
    ) {
      const isGlint = this.tagName === "rect";
      const isFloat =
        iterations === Infinity && frames.some((frame) => "rotate" in frame);
      idling.glints += Number(isGlint);
      idling.floats += Number(isFloat);
      return {
        cancel: () => {
          idling.glints -= Number(isGlint);
          idling.floats -= Number(isFloat);
        },
      };
    },
  });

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

  const mouse = (type: string, x: number, y: number) =>
    showAgentCommand(
      entry,
      "Input.dispatchMouseEvent",
      { type, x, y },
      undefined,
    );
  const press = () => mouse("mousePressed", 100, 100);
  const typeKey = () =>
    showAgentCommand(
      entry,
      "Input.dispatchKeyEvent",
      { key: "a", type: "keyDown" },
      undefined,
    );
  const dart = () => {
    const pose = shadow?.querySelector("svg")?.parentElement;
    const [, x, y] =
      /translate\((.+)px, (.+)px\)/.exec(
        pose?.parentElement?.parentElement?.style.transform ?? "",
      ) ?? [];
    return {
      isShown: pose?.style.opacity !== "0",
      isUpright: pose?.style.transform.startsWith("rotate(0deg)"),
      x: Number(x),
      y: Number(y),
    };
  };
  const frame = (ms: number) => {
    now += ms;
    const draw = next;
    next = undefined;
    draw?.(now);
    const pose = shadow?.querySelector("svg")?.parentElement;
    return Number(/scale\((.+)\)/.exec(pose?.style.transform ?? "")?.[1]);
  };
  return { dart, frame, idling, mouse, press, typeKey };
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

it("floats the dart and passes light through it only while it rests between acts", async () => {
  const { frame, idling, mouse, press } = drawPointer();
  await press();
  await vi.advanceTimersByTimeAsync(5000);
  // Held down, as in a drag, it is not at rest.
  expect(idling).toEqual({ floats: 0, glints: 0 });
  await mouse("mouseReleased", 100, 100);
  expect(idling).toEqual({ floats: 0, glints: 0 });
  await vi.advanceTimersByTimeAsync(1000);
  expect(idling).toEqual({ floats: 1, glints: 1 });
  void mouse("mouseMoved", 300, 100);
  await vi.advanceTimersByTimeAsync(0);
  expect(idling).toEqual({ floats: 0, glints: 0 });
  for (let i = 0; i < 40; i++) {
    frame(17);
  }
  await vi.advanceTimersByTimeAsync(1000);
  expect(idling).toEqual({ floats: 1, glints: 1 });
});

it.each([
  { isStraight: true, x: 300 },
  { isStraight: false, x: 900 },
])(
  "glides straight and upright on a short hop only, to $x",
  async ({ isStraight, x }) => {
    const { dart, frame, mouse, press } = drawPointer();
    await press();
    await mouse("mouseReleased", 100, 100);
    void mouse("mouseMoved", x, 100);
    await vi.advanceTimersByTimeAsync(0);
    const path = Array.from({ length: 40 }, () => {
      frame(17);
      return dart();
    });
    expect(path.at(-1)).toMatchObject({ x, y: 100 });
    expect(
      path.every(
        (at) => Math.abs(at.y - 100) < 0.01 && at.isUpright && at.x < x + 0.01,
      ),
    ).toBe(isStraight);
  },
);

it("lands in the field, gives way to the caret there, and comes back to move", async () => {
  const { dart, frame, mouse, typeKey } = drawPointer();
  const field = document.createElement("input");
  document.body.append(field);
  field.focus();
  await typeKey();
  frame(17);
  expect(dart().isShown).toBe(false);
  // Focus moves to a field further off, as a fill does with no press first.
  vi.spyOn(field, "getBoundingClientRect").mockReturnValue(
    new DOMRect(400, 200, 200, 30),
  );
  void typeKey();
  await vi.advanceTimersByTimeAsync(0);
  frame(17);
  expect(dart().isShown).toBe(true);
  for (let i = 0; i < 40; i++) {
    frame(17);
  }
  expect(dart()).toMatchObject({ isShown: false, x: 430, y: 215 });
  void mouse("mouseMoved", 300, 100);
  await vi.advanceTimersByTimeAsync(0);
  expect(dart().isShown).toBe(true);
  field.remove();
});

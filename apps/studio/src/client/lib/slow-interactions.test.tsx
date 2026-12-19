import {
  type SlowInteractions,
  SlowInteractionsSchema,
  slowInteractionsLine,
  WORST_INTERACTIONS,
} from "@/shared/slow-interactions";
import { afterEach, expect, it, vi } from "vitest";

import { type LongFrame, STRETCH_MS, watchSlowFrames } from "./slow-frames";
import { describeTarget, type EventEntry } from "./slow-interactions";

const { frames, interactions } = vi.hoisted(() => ({
  frames: vi.fn(() => Promise.resolve()),
  interactions: vi.fn(() => Promise.resolve()),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    window: {
      noteSlowFrames: { call: frames },
      noteSlowInteractions: { call: interactions },
    },
  }),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  frames.mockClear();
  interactions.mockClear();
  document.body.replaceChildren();
});

/** Delivers entries to the window's observers by the type each asked for. */
function stubObservers() {
  const observers = new Map<string, (entries: unknown[]) => void>();
  vi.stubGlobal(
    "PerformanceObserver",
    class {
      callback: (list: { getEntries: () => unknown[] }) => void;
      constructor(callback: (list: { getEntries: () => unknown[] }) => void) {
        this.callback = callback;
      }
      observe({ type }: { type: string }) {
        observers.set(type, (entries) => {
          this.callback({ getEntries: () => entries });
        });
      }
    },
  );
  return (type: string, entries: unknown[]) => observers.get(type)?.(entries);
}

/** An entry as Chromium hands one over: its fields are getters on its prototype. */
function entry(over: Partial<EventEntry>): EventEntry {
  const fields: EventEntry = {
    duration: 40,
    interactionId: 1,
    name: "pointerdown",
    processingEnd: 1_010,
    processingStart: 1_002,
    startTime: 1_000,
    target: null,
    ...over,
  };
  const prototype = Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [key, { get: () => value }]),
  );
  return Object.create(Object.defineProperties({}, prototype)) as EventEntry;
}

function control(html: string) {
  document.body.innerHTML = html;
  return document.body.querySelector("button, textarea") ?? document.body;
}

it("describes a control by its role and the app's marks, never its label or value", () => {
  expect(
    describeTarget(
      control(
        `<div data-group-row="chat-4f2a"><button aria-label="Taxes for Maria" title="Taxes">Taxes for Maria</button></div>`,
      ),
    ),
  ).toBe("button data-group-row");
  expect(
    describeTarget(
      control(
        `<button data-slot="sidebar-menu-button" role="tab">Taxes</button>`,
      ),
    ),
  ).toBe("tab data-slot=sidebar-menu-button");
  expect(
    describeTarget(
      control(`<textarea data-slot="my secret words">hello</textarea>`),
    ),
  ).toBe("textarea data-slot");
  expect(describeTarget(null)).toBe("gone");
});

it("reports a stretch's slow interactions with the long frame that handled each", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("location", { protocol: "http:" });
  const deliver = stubObservers();
  watchSlowFrames();
  const field = control(`<textarea></textarea>`);
  const button = control(`<button data-slot="button"></button>`);
  deliver("event", [
    // A key in a text field is slow past 33 ms; a press past 50 ms.
    entry({ duration: 40, interactionId: 1, name: "keydown", target: field }),
    entry({ duration: 48, interactionId: 2, target: button }),
    // One click: its pointerdown, then its pointerup and click drawn in one
    // frame, which read as one from the pointerup coming in.
    entry({ duration: 64, interactionId: 3, target: button }),
    entry({
      duration: 130,
      interactionId: 3,
      name: "pointerup",
      processingEnd: 1_993,
      processingStart: 1_992,
      startTime: 1_990,
      target: button,
    }),
    entry({
      duration: 120,
      interactionId: 3,
      name: "click",
      processingEnd: 2_090,
      processingStart: 2_004,
      startTime: 2_000,
      target: button,
    }),
    // Not an interaction: a pointer passing over.
    entry({ duration: 300, interactionId: 0, name: "pointerover" }),
  ]);
  deliver("long-animation-frame", [
    {
      blockingDuration: 50,
      duration: 110,
      firstUIEventTimestamp: 1_990,
      scripts: [
        {
          duration: 80,
          forcedStyleAndLayoutDuration: 0,
          invoker: "BUTTON.onclick",
          invokerType: "event-listener",
          sourceFunctionName: "dispatchDiscreteEvent",
          sourceURL: "http://localhost:5173/node_modules/react-dom.js",
        },
      ],
      startTime: 1_995,
      styleAndLayoutStart: 2_085,
    } satisfies LongFrame,
  ]);
  await vi.advanceTimersByTimeAsync(STRETCH_MS);
  expect(frames).toHaveBeenCalledTimes(1);
  expect(interactions.mock.calls).toMatchInlineSnapshot(`
    [
      [
        {
          "maxMs": 130,
          "over100": 1,
          "slow": 2,
          "worst": [
            {
              "delayMs": 2,
              "frame": {
                "layoutMs": 20,
                "ms": 110,
                "script": "BUTTON.onclick dispatchDiscreteEvent react-dom.js",
              },
              "kind": "click",
              "ms": 130,
              "paintMs": 30,
              "runMs": 98,
              "target": "button data-slot=button",
            },
            {
              "delayMs": 2,
              "kind": "keydown",
              "ms": 40,
              "paintMs": 30,
              "runMs": 8,
              "target": "textarea",
            },
          ],
        },
      ],
    ]
  `);
});

it("sends no interactions line for a stretch with none slow", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("location", { protocol: "studio:" });
  const deliver = stubObservers();
  watchSlowFrames();
  deliver("event", [entry({ duration: 48 })]);
  await vi.advanceTimersByTimeAsync(STRETCH_MS * 2);
  expect(interactions).not.toHaveBeenCalled();
  expect(frames).not.toHaveBeenCalled();
});

it("keeps the line within 540 bytes at its longest", () => {
  const most = 99_999;
  const longest: SlowInteractions = {
    maxMs: most,
    of: most,
    over100: most,
    slow: most,
    worst: Array.from({ length: WORST_INTERACTIONS }, () => ({
      delayMs: most,
      frame: { layoutMs: most, ms: most, script: "s".repeat(80) },
      kind: "k".repeat(24),
      ms: most,
      paintMs: most,
      runMs: most,
      target: "t".repeat(48),
    })),
  };
  const line = slowInteractionsLine(SlowInteractionsSchema.parse(longest));
  expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(540);
});

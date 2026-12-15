import { expect, it, vi } from "vitest";

import { withViewerBridge } from "./viewers";

type Message = { id?: number; method?: string; params?: unknown };

/** Runs the bridge in this document, with a host on the other end of its port that answers `answers`. */
function startBridge(answers: Record<string, unknown>) {
  const html = withViewerBridge("");
  const script = /<script>(.*)<\/script>/s.exec(html)?.[1] ?? "";
  // The bridge's own source, run as the viewer's page runs it.
  // oxlint-disable-next-line no-implied-eval
  new Function(script)();
  const channel = new MessageChannel();
  channel.port1.onmessage = ({ data }: MessageEvent<Message>) => {
    if (data.id !== undefined && data.method !== undefined) {
      channel.port1.postMessage({
        id: data.id,
        jsonrpc: "2.0",
        result: answers[data.method] ?? {},
      });
    }
  };
  globalThis.dispatchEvent(
    new MessageEvent("message", { ports: [channel.port2], source: window }),
  );
  // Set by the bridge just run.
  return (globalThis as unknown as { instrument: Bridge }).instrument;
}

type Bridge = {
  bar: { set: (controls: unknown[]) => Promise<{ refused: unknown[] }> };
  on: (name: string, listener: (press: unknown) => void) => void;
};

it("answers a bar key the host accepted, and leaves a bare key to a field", async () => {
  const instrument = startBridge({
    "ui/bar": {
      keys: [
        { chord: "mod+shift+z", id: "redo" },
        { chord: "g", id: "grid" },
      ],
      refused: [{ id: "tab", key: "mod+t", reason: "taken" }],
    },
  });
  const pressed = vi.fn();
  instrument.on("bar", pressed);
  const answer = await instrument.bar.set([
    { id: "redo", key: "mod+shift+z", kind: "button", label: "Redo" },
    { id: "grid", key: "g", kind: "toggle", label: "Grid", pressed: false },
  ]);
  expect(answer).toEqual({
    refused: [{ id: "tab", key: "mod+t", reason: "taken" }],
  });

  const field = document.body.appendChild(document.createElement("input"));
  const press = (target: EventTarget, init: KeyboardEventInit) =>
    target.dispatchEvent(
      new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        ...init,
      }),
    );
  press(document.body, {
    code: "KeyZ",
    ctrlKey: true,
    key: "Z",
    shiftKey: true,
  });
  press(field, { code: "KeyG", key: "g" });
  press(document.body, { code: "KeyG", key: "g" });
  expect(pressed.mock.calls).toEqual([
    [{ id: "redo" }],
    [{ id: "grid", value: true }],
  ]);
});

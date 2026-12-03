import type { WebContents } from "electron";

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { BrowserEntry } from "./entry";

import {
  holdPickersForAgent,
  releasePickersToPerson,
  takesRefusedPicker,
} from "./agent-pickers";

const notePageRefusedPicker = vi.hoisted(() => vi.fn());
vi.mock("@instrument-org/workspace/electron", () => ({
  notePageRefusedPicker,
}));
vi.mock("./log", () => ({ log: { info: vi.fn(), warn: vi.fn() } }));

// A tab's entry whose debugger records the commands main sends it, running
// `before` ahead of answering each.
function tab(before?: (method: string) => Promise<void> | void) {
  const sent: string[] = [];
  const webContents = {
    debugger: {
      isAttached: () => true,
      sendCommand: vi.fn(async (method: string, params?: object) => {
        await before?.(method);
        sent.push(
          method === "Page.setInterceptFileChooserDialog"
            ? `${method} ${JSON.stringify(params)}`
            : method,
        );
        return method === "Page.addScriptToEvaluateOnNewDocument"
          ? { identifier: "1" }
          : {};
      }),
    },
    isDestroyed: () => false,
  } as unknown as WebContents;
  // Cast: the hold reads only these fields of an entry.
  const entry = { targetId: "tab_1", webContents } as unknown as BrowserEntry;
  return { entry, sent };
}

beforeEach(() => {
  notePageRefusedPicker.mockClear();
});

describe("pickers held while an agent drives a tab", () => {
  it("are held once, given back at the person's input, and held again at the agent's next command", async () => {
    const { entry, sent } = tab();

    await holdPickersForAgent(entry);
    await holdPickersForAgent(entry);
    releasePickersToPerson(entry);
    await vi.waitFor(() => {
      expect(sent).toContain("Page.removeScriptToEvaluateOnNewDocument");
    });
    await holdPickersForAgent(entry);

    expect(sent).toMatchInlineSnapshot(`
      [
        "Page.enable",
        "Page.setInterceptFileChooserDialog {"enabled":true}",
        "Runtime.addBinding",
        "Page.addScriptToEvaluateOnNewDocument",
        "Runtime.evaluate",
        "Page.setInterceptFileChooserDialog {"enabled":false}",
        "Runtime.evaluate",
        "Page.removeScriptToEvaluateOnNewDocument",
        "Page.enable",
        "Page.setInterceptFileChooserDialog {"enabled":true}",
        "Runtime.addBinding",
        "Page.addScriptToEvaluateOnNewDocument",
        "Runtime.evaluate",
      ]
    `);
  });

  it("leave no page script behind when holding fails partway", async () => {
    const { entry, sent } = tab((method) => {
      if (method === "Runtime.evaluate" && !sent.includes("Runtime.evaluate")) {
        throw new Error("Execution context was destroyed");
      }
    });

    await holdPickersForAgent(entry);

    await vi.waitFor(() => {
      expect(sent).toContain("Page.removeScriptToEvaluateOnNewDocument");
    });
    expect(sent).toContain(
      'Page.setInterceptFileChooserDialog {"enabled":false}',
    );
  });

  it("leave no page script behind when the person's input comes while holding", async () => {
    let released = false;
    const { entry, sent } = tab((method) => {
      if (method === "Page.addScriptToEvaluateOnNewDocument" && !released) {
        released = true;
        releasePickersToPerson(entry);
      }
    });

    await holdPickersForAgent(entry);

    await vi.waitFor(() => {
      expect(sent).toContain("Page.removeScriptToEvaluateOnNewDocument");
    });
    expect(sent.at(-1)).not.toBe("Runtime.evaluate");
  });

  it.each([
    ["Page.fileChooserOpened", {}, "file"],
    [
      "Runtime.bindingCalled",
      { name: "__instrumentRefusedPicker", payload: "print" },
      "print",
    ],
  ])("tell the session of %s", (method, params, picker) => {
    const { entry } = tab();

    expect(takesRefusedPicker(entry, method, params)).toBe(true);
    expect(notePageRefusedPicker).toHaveBeenCalledWith("tab_1", picker);
  });

  it("leave the page's own bindings and other events to the agent", () => {
    const { entry } = tab();

    expect(
      takesRefusedPicker(entry, "Runtime.bindingCalled", {
        name: "pageBinding",
        payload: "print",
      }),
    ).toBe(false);
    expect(takesRefusedPicker(entry, "Page.loadEventFired", {})).toBe(false);
    expect(notePageRefusedPicker).not.toHaveBeenCalled();
  });
});

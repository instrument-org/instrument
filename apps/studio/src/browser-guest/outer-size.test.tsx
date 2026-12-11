import { afterEach, describe, expect, it, vi } from "vitest";

import { sizeWindowAsPageInPage } from "./outer-size";

vi.mock("electron", () => ({
  contextBridge: { executeInMainWorld: vi.fn() },
  ipcRenderer: { on: vi.fn(), send: vi.fn(), sendSync: vi.fn() },
}));

/** The common test for docked DevTools, Discord's among them. */
function looksLikeDevToolsOpen() {
  const wide = window.outerWidth - window.innerWidth > 160;
  const tall = window.outerHeight - window.innerHeight > 160;
  return !(wide && tall) && (wide || tall);
}

/** A 1240 × 840 window around a viewport of `inner`, as a `<webview>` reports it. */
function windowAround(inner: [number, number]) {
  const values = {
    innerHeight: inner[1],
    innerWidth: inner[0],
    outerHeight: 840,
    outerWidth: 1240,
  };
  for (const [name, value] of Object.entries(values)) {
    Object.defineProperty(window, name, {
      configurable: true,
      get: () => value,
    });
  }
}

describe("sizeWindowAsPageInPage", () => {
  afterEach(() => {
    for (const name of [
      "outerWidth",
      "outerHeight",
      "innerWidth",
      "innerHeight",
    ]) {
      Reflect.deleteProperty(window, name);
    }
  });

  it("gives a page beside the sidebar a window that does not read as DevTools open", () => {
    windowAround([960, 780]);
    expect(looksLikeDevToolsOpen()).toBe(true);

    sizeWindowAsPageInPage(85, null);

    expect(looksLikeDevToolsOpen()).toBe(false);
    expect([window.outerWidth, window.outerHeight]).toEqual([960, 865]);
  });

  it("gives a frame in the page the page's window", () => {
    windowAround([300, 200]);

    sizeWindowAsPageInPage(85, () => [960, 780]);

    expect([window.outerWidth, window.outerHeight]).toEqual([960, 865]);
  });

  it("leaves a frame the real window while the page's size is not known", () => {
    windowAround([300, 200]);

    sizeWindowAsPageInPage(85, () => null);

    expect([window.outerWidth, window.outerHeight]).toEqual([1240, 840]);
  });
});

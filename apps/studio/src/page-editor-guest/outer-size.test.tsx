import { afterEach, describe, expect, it, vi } from "vitest";

import {
  readsDevToolsFromWindowSize,
  sizeWindowAsPageInPage,
} from "./outer-size";

vi.mock("electron", () => ({
  contextBridge: { executeInMainWorld: vi.fn() },
}));

/** Discord's own test for docked DevTools, from its web client. */
function looksLikeDevToolsOpen() {
  const wide = window.outerWidth - window.innerWidth > 160;
  const tall = window.outerHeight - window.innerHeight > 160;
  return !(wide && tall) && (wide || tall);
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
    // A 1240 px window with the sidebar open leaves the page 960 px of it.
    Object.defineProperty(window, "outerWidth", {
      configurable: true,
      value: 1240,
    });
    Object.defineProperty(window, "outerHeight", {
      configurable: true,
      value: 840,
    });
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 960,
    });
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: 780,
    });
    expect(looksLikeDevToolsOpen()).toBe(true);

    sizeWindowAsPageInPage(85);

    expect(looksLikeDevToolsOpen()).toBe(false);
    expect([window.outerWidth, window.outerHeight]).toEqual([960, 865]);
  });
});

describe("readsDevToolsFromWindowSize", () => {
  it.each([
    ["discord.com", true],
    ["ptb.discord.com", true],
    ["notdiscord.com", false],
  ])("%s → %s", (hostname, expected) => {
    expect(readsDevToolsFromWindowSize(hostname)).toBe(expected);
  });
});

import { describe, expect, it } from "vitest";

import { shortcutAccelerator } from "./parse-shortcut";

describe("shortcutAccelerator", () => {
  it.each([
    ["Cmd+Shift+4", "CmdOrCtrl+Shift+4"],
    ["ctrl + c", "Control+C"],
    ["⇧⌘T", "Shift+CmdOrCtrl+T"],
    ["⌥⌘Esc", "Alt+CmdOrCtrl+Esc"],
    ["Option+Left", "Alt+Left"],
    ["Cmd++", "CmdOrCtrl+Plus"],
    ["F11", undefined],
    ["Shift+F11", "Shift+F11"],
    ["Esc", "Esc"],
    ["Return", "Return"],
  ])("reads %s", (text, accelerator) => {
    expect(shortcutAccelerator(text)).toBe(accelerator);
  });

  it.each([
    "Z",
    "Shift",
    "⌘",
    "Delete",
    "a+b",
    "1+1",
    "x + y",
    "Cmd+Shift",
    "Save+Close",
    "npm run build",
    "Space bar",
  ])("leaves %s as code", (text) => {
    expect(shortcutAccelerator(text)).toBeUndefined();
  });
});

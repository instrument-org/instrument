import { describe, expect, it } from "vitest";

import {
  menuAnswerFor,
  type MenuItemLike,
} from "@/electron-main/menus/menu-chord";

const item = (fields: {
  accelerator?: string;
  enabled?: boolean;
  role?: string;
  submenu?: MenuItemLike[];
  visible?: boolean;
}): MenuItemLike => ({
  accelerator: fields.accelerator ?? null,
  enabled: fields.enabled ?? true,
  getDefaultRoleAccelerator: () =>
    fields.role === "copy" ? "CommandOrControl+C" : undefined,
  role: fields.role ?? null,
  submenu: fields.submenu ? { items: fields.submenu } : null,
  visible: fields.visible ?? true,
});

const press = (key: string) => ({
  alt: false,
  code: `Key${key.toUpperCase()}`,
  control: false,
  key,
  meta: true,
  shift: false,
});

describe("menuAnswerFor", () => {
  it.each([
    {
      answer: "enabled",
      key: "k",
      menu: [item({ accelerator: "CmdOrCtrl+K" })],
    },
    { answer: "enabled", key: "c", menu: [item({ role: "copy" })] },
    {
      answer: "disabled",
      key: "k",
      menu: [item({ accelerator: "CmdOrCtrl+K", enabled: false })],
    },
    {
      answer: "disabled",
      key: "k",
      menu: [
        item({
          submenu: [item({ accelerator: "CmdOrCtrl+K" })],
          visible: false,
        }),
      ],
    },
    { answer: "none", key: "j", menu: [item({ accelerator: "CmdOrCtrl+K" })] },
  ])("⌘$key is $answer", ({ answer, key, menu }) => {
    expect(
      menuAnswerFor({ items: [item({ submenu: menu })] }, press(key), {
        isMac: true,
      }),
    ).toBe(answer);
  });

  // The app's second chords are hidden items, and with Command held a Mac
  // reports the key's plain character, Shift or not.
  it("finds the hidden item for ⇧⌘], which a Mac reports as ]", () => {
    const next = item({ accelerator: "CmdOrCtrl+Shift+]", visible: false });
    expect(
      menuAnswerFor(
        { items: [item({ submenu: [next] })] },
        { ...press("]"), code: "BracketRight", shift: true },
        { isMac: true },
      ),
    ).toBe("enabled");
  });

  it("is unread when a role item's chord can't be read", () => {
    const copy = {
      ...item({ role: "copy" }),
      getDefaultRoleAccelerator: undefined,
    };
    expect(
      menuAnswerFor({ items: [item({ submenu: [copy] })] }, press("j"), {
        isMac: true,
      }),
    ).toBe("unread");
  });
});

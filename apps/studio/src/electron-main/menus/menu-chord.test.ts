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
});

import { ChatIdSchema } from "@instrument-org/workspace/electron";
import { expect, it, vi } from "vitest";

import { createChatNotifications } from "./chat-notifications";

const CHAT = ChatIdSchema.parse("groceries");
const OTHER = ChatIdSchema.parse("trip");

function shown({ overApp = false } = {}) {
  const notifications = createChatNotifications<string>();
  const close = vi.fn<() => void>();
  const remove = notifications.add(CHAT, { close, overApp });
  return { close, notifications, remove };
}

it("closes a chat's notification once the chat is up in the focused window", () => {
  const { close, notifications } = shown();
  notifications.chatOnScreen("main", OTHER, { focused: true, up: true });
  expect(close).not.toHaveBeenCalled();
  notifications.chatOnScreen("main", CHAT, { focused: true, up: true });
  notifications.chatOnScreen("main", CHAT, { focused: true, up: true });
  expect(close).toHaveBeenCalledTimes(1);
});

it("keeps one whose chat is up in another window until that window is focused", () => {
  const { close, notifications } = shown();
  notifications.chatOnScreen("side", CHAT, { focused: false, up: true });
  notifications.windowFocused("main");
  expect(close).not.toHaveBeenCalled();
  notifications.windowFocused("side");
  expect(close).toHaveBeenCalledTimes(1);
});

it("keeps one whose chat left the window before it was focused", () => {
  const { close, notifications } = shown();
  notifications.chatOnScreen("side", CHAT, { focused: false, up: true });
  notifications.chatOnScreen("side", CHAT, { focused: false, up: false });
  notifications.windowFocused("side");
  expect(close).not.toHaveBeenCalled();
});

it("forgets a closed window's chats", () => {
  const { close, notifications } = shown();
  notifications.chatOnScreen("side", CHAT, { focused: false, up: true });
  notifications.windowClosed("side");
  notifications.windowFocused("side");
  expect(close).not.toHaveBeenCalled();
});

it("keeps one put up over the app", () => {
  const { close, notifications } = shown({ overApp: true });
  notifications.chatOnScreen("main", CHAT, { focused: true, up: true });
  expect(close).not.toHaveBeenCalled();
});

it("leaves alone one the person already answered", () => {
  const { close, notifications, remove } = shown();
  remove();
  notifications.chatOnScreen("main", CHAT, { focused: true, up: true });
  expect(close).not.toHaveBeenCalled();
});

it("closes a chat's earlier scheduled run notification as the next run's goes up", () => {
  const notifications = createChatNotifications<string>();
  const reply = vi.fn<() => void>();
  const firstRun = vi.fn<() => void>();
  const otherChatRun = vi.fn<() => void>();
  notifications.add(CHAT, { close: reply, overApp: false });
  notifications.add(CHAT, { close: firstRun, overApp: false, run: true });
  notifications.add(OTHER, { close: otherChatRun, overApp: true, run: true });
  const secondRun = vi.fn<() => void>();
  notifications.add(CHAT, { close: secondRun, overApp: true, run: true });
  expect(firstRun).toHaveBeenCalledTimes(1);
  expect(reply).not.toHaveBeenCalled();
  expect(otherChatRun).not.toHaveBeenCalled();
  expect(secondRun).not.toHaveBeenCalled();
});

it("tells whether a chat is on screen in a window that qualifies", () => {
  const { notifications } = shown();
  const isFocused = (window: string) => window === "main";
  notifications.chatOnScreen("side", CHAT, { focused: false, up: true });
  expect(notifications.isOnScreen(CHAT, isFocused)).toBe(false);
  notifications.chatOnScreen("main", CHAT, { focused: true, up: true });
  expect(notifications.isOnScreen(CHAT, isFocused)).toBe(true);
  expect(notifications.isOnScreen(OTHER, isFocused)).toBe(false);
});

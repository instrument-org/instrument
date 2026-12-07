import { type ChatId } from "@instrument-org/workspace/electron";
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({}));
vi.mock("@/electron-main/stores/workspace/preferences", () => ({}));
vi.mock("./agent-completion-notifications", () => ({}));

const { createWaitingChats } = await import("./app-icon-attention");

describe("createWaitingChats", () => {
  const first = "2026-12-07-rename-photos" as ChatId;
  const second = "2026-12-07-trip-budget" as ChatId;

  it("calls for attention once per card, never for one already up at start", () => {
    const chats = createWaitingChats();
    expect(chats.note(first, "up-at-start", { quiet: true })).toBe(false);
    expect(chats.note(second, "new")).toBe(true);
    expect(chats.note(second, "new")).toBe(false);
    expect(chats.count).toBe(2);

    expect(chats.note(first, undefined)).toBe(false);
    expect(chats.count).toBe(1);
    expect(chats.note(first, "next")).toBe(true);
    expect(chats.note(first, "up-at-start")).toBe(false);
  });
});

import { type ChatId } from "@instrument-org/workspace/electron";
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({}));
vi.mock("@/electron-main/stores/workspace/preferences", () => ({}));
vi.mock("./agent-completion-notifications", () => ({}));

const { createWaitingChats } = await import("./app-icon-attention");

describe("createWaitingChats", () => {
  const first = "2026-12-07-rename-photos" as ChatId;
  const second = "2026-12-07-trip-budget" as ChatId;
  const since = Date.parse("2026-12-08T09:00:00Z");
  const card = (id: string, at: string) => ({ askedAt: new Date(at), id });

  it("calls for attention once per card raised since the app started", () => {
    const chats = createWaitingChats({ since });
    expect(chats.note(first, card("old", "2026-11-10T13:51:58Z"))).toBe(false);
    expect(chats.count).toBe(0);

    expect(chats.note(second, card("new", "2026-12-08T09:05:00Z"))).toBe(true);
    expect(chats.note(second, card("new", "2026-12-08T09:05:00Z"))).toBe(false);
    expect(chats.count).toBe(1);

    expect(chats.note(second, undefined)).toBe(false);
    expect(chats.count).toBe(0);
    expect(chats.note(first, card("next", "2026-12-08T09:10:00Z"))).toBe(true);
    expect(chats.note(first, card("new", "2026-12-08T09:05:00Z"))).toBe(false);
    expect(chats.count).toBe(1);
  });
});

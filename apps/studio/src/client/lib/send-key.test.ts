import { describe, expect, it, vi } from "vitest";

import { takeSendKey } from "./send-key";

vi.mock("@/client/lib/utils", () => ({
  commandKeyHeld: (event: { metaKey: boolean }) => event.metaKey,
}));

const press = (key: string, metaKey: boolean) => {
  const preventDefault = vi.fn();
  return {
    isTaken: takeSendKey({ ctrlKey: false, key, metaKey, preventDefault }),
    wasPrevented: preventDefault.mock.calls.length > 0,
  };
};

describe("takeSendKey", () => {
  it.each([
    ["the command key with Return", "Enter", true, true],
    ["Return alone, which starts a line", "Enter", false, false],
    ["the command key with another key", "a", true, false],
  ])("%s", (_, key, metaKey, isSend) => {
    expect(press(key, metaKey)).toEqual({
      isTaken: isSend,
      wasPrevented: isSend,
    });
  });
});

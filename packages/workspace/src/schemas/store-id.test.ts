import { ulid } from "ulid";
import { afterEach, expect, it, vi } from "vitest";

import { StoreId } from "./store-id";

afterEach(() => {
  vi.useRealTimers();
});

it("mints a message id after one another device wrote, with this clock behind", () => {
  // Minted on a computer whose clock is thirty seconds ahead of this one.
  const theirs = StoreId.MessageSchema.parse(
    `msg_${ulid(Date.parse("2026-12-19T10:00:30Z"))}`,
  );
  vi.useFakeTimers({ now: new Date("2026-12-19T10:00:00Z") });
  StoreId.noteMessageRead(theirs);
  expect(StoreId.newMessageId() > theirs).toBe(true);
});

it("passes over an id from a clock far ahead, so one bad device can't pin new ids", () => {
  vi.useFakeTimers({ now: new Date("2026-12-19T10:00:00Z") });
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const theirs = StoreId.MessageSchema.parse(
    `msg_${ulid(Date.parse("2027-12-19T10:00:00Z"))}`,
  );

  StoreId.noteMessageRead(theirs);

  expect(StoreId.newMessageId() < theirs).toBe(true);
  expect(warn).toHaveBeenCalledOnce();
});

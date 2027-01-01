import { expect, it } from "vitest";

import { type NoticeRests, restNotices } from "./new-tab-notice-rests";

const DAY = 24 * 60 * 60 * 1000;

const daysHidden = (rests: NoticeRests, id: string, now: number) =>
  ((rests[id]?.hiddenUntil ?? now) - now) / DAY;

it("hides a closed notice for a month, then for three, and a pressed one for a month each time", () => {
  const first = restNotices({}, ["disk"], { isClosed: true, now: 0 });
  expect(daysHidden(first, "disk", 0)).toBe(30);

  const now = 31 * DAY;
  const pressed = restNotices(first, ["disk"], { isClosed: false, now });
  expect(daysHidden(pressed, "disk", now)).toBe(30);
  const again = restNotices(pressed, ["disk"], { isClosed: true, now });
  expect(daysHidden(again, "disk", now)).toBe(90);
});

it("keeps the others' rests, and forgets one that ended a year ago", () => {
  const rests = {
    lately: { closes: 1, hiddenUntil: 400 * DAY },
    "long ago": { closes: 2, hiddenUntil: 30 * DAY },
  };
  const next = restNotices(rests, ["disk"], { isClosed: true, now: 420 * DAY });
  expect(Object.keys(next)).toEqual(["lately", "disk"]);
});

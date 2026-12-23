import { listWords, TIME_RANGES, type TimeRangeId } from "./browsing-data";

/** The detail line under what can be cleared: how many things in the range. */
export function thingsDetail(count: number): string {
  if (count === 0) {
    return "Nothing";
  }
  return `${count} ${count === 1 ? "thing" : "things"}`;
}

/** What the toast after clearing lists under its title, by what was picked and from when. */
export function activityClearedWords({
  changes,
  opened,
  range,
  requests,
}: {
  changes: boolean;
  opened: boolean;
  range: TimeRangeId;
  requests: boolean;
}): string {
  const what = listWords([
    ...(opened ? ["files and chats you opened"] : []),
    ...(changes ? ["changes you made"] : []),
    ...(requests ? ["AI usage"] : []),
  ]);
  const phrase =
    TIME_RANGES.find((option) => option.id === range)?.phrase ?? null;
  return `${what}${phrase ? ` ${phrase}` : ""}`;
}

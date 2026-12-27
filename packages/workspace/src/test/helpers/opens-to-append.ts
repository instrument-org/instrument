import { constants } from "node:fs";

/** Whether a file is opened to append to: `a+`, or the flags `RecordWriter` opens a log with that has to be there. */
export function opensToAppend(flags: number | string | undefined): boolean {
  return typeof flags === "number"
    ? (flags & constants.O_APPEND) !== 0
    : flags === "a+";
}

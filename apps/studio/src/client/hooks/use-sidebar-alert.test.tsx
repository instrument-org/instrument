import { type BellNotice } from "@/shared/notices";
import { describe, expect, it } from "vitest";

import { helpDotOf } from "./use-sidebar-alert";

const notice = (fields: Partial<BellNotice>): BellNotice => ({
  body: "",
  id: "n1",
  kind: "announcement",
  publishedAt: "2026-11-29T00:00:00.000Z",
  seen: true,
  severity: "info",
  title: "",
  ...fields,
});

describe("helpDotOf", () => {
  it.each([
    [
      "nothing waiting",
      { isUpdateReady: false, notices: [], problemCount: 0 },
      null,
    ],
    [
      "an update ready",
      { isUpdateReady: true, notices: [], problemCount: 0 },
      "new",
    ],
    [
      "a notice not yet seen",
      {
        isUpdateReady: false,
        notices: [notice({ seen: false })],
        problemCount: 0,
      },
      "new",
    ],
    [
      "a seen notice",
      { isUpdateReady: false, notices: [notice({})], problemCount: 0 },
      null,
    ],
    [
      "a critical notice, seen or not",
      {
        isUpdateReady: true,
        notices: [notice({ severity: "critical" })],
        problemCount: 0,
      },
      "problem",
    ],
    [
      "a crash to report",
      { isUpdateReady: false, notices: [], problemCount: 1 },
      "problem",
    ],
  ] as const)("%s", (_, input, dot) => {
    expect(helpDotOf(input)).toBe(dot);
  });
});

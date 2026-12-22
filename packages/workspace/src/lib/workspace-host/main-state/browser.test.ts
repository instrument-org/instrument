import path from "node:path";
import { describe, expect, it } from "vitest";

import { createStubBrowserConfig } from "../../../test/helpers/stub-browser-config";
import { type AbsolutePath } from "../../../schemas/paths";
import {
  type BrowserConfig,
  type BrowserTargetId,
  BrowserTargetIdSchema,
} from "../../../types";
import { createSnapshot } from "../../snapshot";
import { browserReads, browserStateOf } from "./browser";

const awake = BrowserTargetIdSchema.parse("tab_00000000018888888888888888");
const asleep = BrowserTargetIdSchema.parse("tab_00000000019999999999999999");
const spare = BrowserTargetIdSchema.parse("tab_00000000017777777777777777");
const gone = BrowserTargetIdSchema.parse("tab_00000000016666666666666666");
const partitionDir = path.resolve("/profiles/one") as AbsolutePath;

/**
 * Main's browser views, as the browser-view manager answers for them: a
 * page awake, edited and making sound, one asleep and busy, and a spare
 * with no page yet.
 */
function managerLike(): {
  browser: BrowserConfig;
  targets: BrowserTargetId[];
} {
  const kept = new Set([awake, asleep, spare]);
  return {
    browser: {
      ...createStubBrowserConfig(),
      getTargetAddress: (targetId) =>
        targetId === awake
          ? "https://example.com/page#moved"
          : targetId === asleep
            ? "https://example.com/other"
            : undefined,
      getTargetMeta: (targetId) =>
        kept.has(targetId) ? { partitionDir } : null,
      guestCost: (targetId) =>
        targetId === spare || !kept.has(targetId)
          ? null
          : { cpuPercent: 4, memoryBytes: 2048, sharedWith: [] },
      isGuestAsleep: (targetId) => targetId === asleep,
      isGuestBusy: (targetId) => targetId === asleep,
      isGuestEdited: (targetId) => targetId === awake,
      pageTabCount: () => 2,
      personInputAt: (targetId) => (targetId === awake ? 1_700_000 : undefined),
      tabsWithSoundNews: () => [awake],
    },
    targets: [awake, asleep, spare],
  };
}

describe("the host's copy of main's browser views", () => {
  it("answers each synchronous read as the browser-view manager does", () => {
    const main = managerLike();
    const state =
      createSnapshot<ReturnType<typeof browserStateOf>>("Main's state");
    // Sent over a port, as main's inbox does.
    state.set(structuredClone(browserStateOf(main, main.targets)));
    const host = browserReads(state);

    for (const targetId of [awake, asleep, spare, gone]) {
      expect({
        address: host.getTargetAddress(targetId),
        asleep: host.isGuestAsleep(targetId),
        busy: host.isGuestBusy(targetId),
        cost: host.guestCost(targetId),
        edited: host.isGuestEdited(targetId),
        meta: host.getTargetMeta(targetId),
        personInputAt: host.personInputAt(targetId),
      }).toEqual({
        address: main.browser.getTargetAddress(targetId),
        asleep: main.browser.isGuestAsleep(targetId),
        busy: main.browser.isGuestBusy(targetId),
        cost: main.browser.guestCost(targetId),
        edited: main.browser.isGuestEdited(targetId),
        meta: main.browser.getTargetMeta(targetId),
        personInputAt: main.browser.personInputAt(targetId),
      });
    }
    expect(host.tabsWithSoundNews()).toEqual(main.browser.tabsWithSoundNews());
    expect(host.pageTabCount?.()).toBe(main.browser.pageTabCount?.());
  });
});

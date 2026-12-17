import { type WindowTab } from "@/shared/window/window-tab";

import { historyOf } from "@/shared/window/tab-history";

/** Which way a step goes. */
export type StepDirection = "back" | "forward";

/**
 * The histories a tab can step through, innermost first: the page's own (its
 * guest's, whether the page is the tab or is drawn beside a file screen's
 * tree), the screen's own router, and the visits across the boundary between
 * pages and screens. Past them all, back from a tab a link opened closes it
 * and returns to the tab the link was in (`backToOpenerOf`), and back from
 * the one tab of a group made to step back from closes the group and returns
 * to the group it was opened from (`groupToStepBackTo`).
 */
const STEP_LAYERS = ["guest", "screen", "visits", "opener", "group"] as const;

export type StepLayer = (typeof STEP_LAYERS)[number];

/** Whether each history has anywhere to go, each way. */
export type StepStack = Record<StepLayer, { back: boolean; forward: boolean }>;

/** A history with nowhere to go either way. */
export const NOWHERE = { back: false, forward: false };

/**
 * The history a step walks: the innermost one with somewhere to go that way,
 * so back leaves a page's own history only at its start, a screen's history
 * only at its start, and the tab's visits only at their start. Nothing when
 * no history has anywhere to go.
 */
export function stepOf(
  stack: StepStack,
  direction: StepDirection,
): StepLayer | undefined {
  return STEP_LAYERS.find((layer) => stack[layer][direction]);
}

/**
 * What a tab can step through: its page's history as the guest reports it
 * (the tab's own page, or the one a screen draws in a file's viewer, whose
 * links leave the screen where it stands), its screen's history, and its
 * visits.
 */
export function stepStackOf(
  tab: undefined | WindowTab,
  {
    guest,
    hasOpener = false,
    returnsToGroup = false,
  }: {
    /**
     * What the page's guest reports; nothing while it has not attached, or
     * for a screen that draws no page.
     */
    guest: { canGoBack: boolean; canGoForward: boolean } | undefined;
    /** Whether the tab a link to this one was in is there to return to. */
    hasOpener?: boolean;
    /** Whether closing the tab's group returns to the group it was opened from. */
    returnsToGroup?: boolean;
  },
): StepStack {
  if (!tab) {
    return {
      group: NOWHERE,
      guest: NOWHERE,
      opener: NOWHERE,
      screen: NOWHERE,
      visits: NOWHERE,
    };
  }
  const history = tab.kind === "screen" ? historyOf(tab) : undefined;
  // A page whose guest is not here may have a history it cannot say.
  const isKnownStart = tab.kind === "screen" || guest !== undefined;
  return {
    group: { back: returnsToGroup && isKnownStart, forward: false },
    guest: guest
      ? { back: guest.canGoBack, forward: guest.canGoForward }
      : NOWHERE,
    opener: { back: hasOpener && isKnownStart, forward: false },
    screen: history
      ? {
          back: history.index > 0,
          forward: history.index < history.entries.length - 1,
        }
      : NOWHERE,
    visits: {
      back: Boolean(tab.past?.length),
      forward: Boolean(tab.future?.length),
    },
  };
}

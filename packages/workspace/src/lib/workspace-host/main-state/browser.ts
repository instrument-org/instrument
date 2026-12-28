import { type AbsolutePath } from "../../../schemas/paths";
import { type BrowserConfig, type BrowserTargetId } from "../../../types";

/** What main knows of one in-app browser view, for each synchronous read of it. */
interface GuestState {
  /** `getTargetAddress`; absent with no live guest. */
  address?: string;
  /** `isGuestAsleep`. */
  asleep: boolean;
  /** `isGuestBusy`. */
  busy: boolean;
  /** `guestCost`. */
  cost: ReturnType<BrowserConfig["guestCost"]>;
  /** `isGuestEdited`. */
  edited: boolean;
  /** `getTargetMeta`. */
  meta: { partitionDir: AbsolutePath };
  /** `isGuestPopup`. */
  popup: boolean;
  /** `personInputAt`; absent while nobody has. */
  personInputAt?: number;
  /** Whether it is among `tabsWithSoundNews`. */
  soundNews: boolean;
}

/** What main knows of each in-app browser view that the host reads synchronously. */
export interface BrowserState {
  /**
   * Every view main keeps, by its target: each one `getTargetMeta` answers
   * for, a spare guest included.
   */
  guests: Record<string, GuestState>;
  /** `pageTabCount`; 0 where main keeps no tabs. */
  pageTabCount: number;
}

/** The browser's synchronous reads, which the host answers from its copy of main's state. */
export type BrowserReadName =
  | "getTargetAddress"
  | "getTargetMeta"
  | "guestCost"
  | "isGuestAsleep"
  | "isGuestBusy"
  | "isGuestEdited"
  | "isGuestPopup"
  | "pageTabCount"
  | "personInputAt"
  | "tabsWithSoundNews";

/**
 * `BrowserState` read from a browser's own functions, as main has it: each
 * of `targets` its views, those `getTargetMeta` has no view for left out.
 * A test's browser, whose targets no read lists, has none.
 */
export function browserStateOf(
  { browser }: { browser: BrowserConfig },
  targets: readonly BrowserTargetId[] = [],
): BrowserState {
  const withSoundNews = new Set(browser.tabsWithSoundNews());
  const guests: Record<string, GuestState> = {};
  for (const targetId of targets) {
    const meta = browser.getTargetMeta(targetId);
    if (meta === null) {
      continue;
    }
    const address = browser.getTargetAddress(targetId);
    const personInputAt = browser.personInputAt(targetId);
    guests[targetId] = {
      asleep: browser.isGuestAsleep(targetId),
      busy: browser.isGuestBusy(targetId),
      cost: browser.guestCost(targetId),
      edited: browser.isGuestEdited(targetId),
      meta,
      popup: browser.isGuestPopup(targetId),
      soundNews: withSoundNews.has(targetId),
      ...(address === undefined ? {} : { address }),
      ...(personInputAt === undefined ? {} : { personInputAt }),
    };
  }
  return { guests, pageTabCount: browser.pageTabCount?.() ?? 0 };
}

/** The browser's synchronous reads, answered from `state`. */
export function browserReads(state: {
  current(): BrowserState;
}): Pick<BrowserConfig, BrowserReadName> {
  const guestOf = (targetId: BrowserTargetId): GuestState | undefined => {
    const { guests } = state.current();
    return Object.hasOwn(guests, targetId) ? guests[targetId] : undefined;
  };
  return {
    getTargetAddress: (targetId) => guestOf(targetId)?.address,
    getTargetMeta: (targetId) => guestOf(targetId)?.meta ?? null,
    guestCost: (targetId) => guestOf(targetId)?.cost ?? null,
    isGuestAsleep: (targetId) => guestOf(targetId)?.asleep ?? false,
    isGuestBusy: (targetId) => guestOf(targetId)?.busy ?? false,
    isGuestEdited: (targetId) => guestOf(targetId)?.edited ?? false,
    isGuestPopup: (targetId) => guestOf(targetId)?.popup ?? false,
    pageTabCount: () => state.current().pageTabCount,
    personInputAt: (targetId) => guestOf(targetId)?.personInputAt,
    tabsWithSoundNews: () =>
      Object.entries(state.current().guests).flatMap(([targetId, guest]) =>
        // Keyed by the target ids `browserStateOf` read them for.
        guest.soundNews ? [targetId as BrowserTargetId] : [],
      ),
  };
}

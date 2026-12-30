import { type TabOpValue } from "@/shared/window/tab-ops";

/** How many tabs' picks are kept; the oldest go first past it. */
const KEPT = 256;

/** When the person last picked each tab, by its id, since launch, oldest first. */
const pickedAt = new Map<string, number>();

/**
 * Keeps the tab a window's change of the tabs picked for the person, which an
 * agent's page then leaves up (`isFollowedTo`): one they brought up in its
 * strip or by a shortcut (`pickTab`), one they came to another way with the
 * keyboard (`arriveAt`), one a link of theirs opened or brought up beside its
 * chat, or the tab up on a side they moved the keyboard to or
 * from (`focusSide`), as a press on the tab already up does. A page an agent
 * opens is main's own change, never a window's. `upIn` answers the tab up on
 * each side of a group.
 */
export function notePersonPick(
  { args, op }: { args: readonly unknown[]; op: string },
  value: unknown,
  upIn: (group: string) => readonly string[],
  now: number = Date.now(),
): void {
  const [first, second] = args;
  if (op === "focusSide" && typeof first === "string") {
    for (const tab of upIn(first)) {
      keep(tab, now);
    }
  } else if (op === "pickTab" && typeof first === "string") {
    keep(first, now);
  } else if (op === "arriveAt" && typeof first === "string") {
    // Cast: a change's arguments are untyped until its op is known.
    const options = second as { keepsKeyboard?: boolean } | undefined;
    if (options?.keepsKeyboard !== true) {
      keep(first, now);
    }
  } else if (op === "openPageBesideChat") {
    // Cast: a change's answer is untyped until its op is known.
    const opened = value as TabOpValue<"openPageBesideChat">;
    if (opened !== undefined && "id" in opened && opened.front) {
      keep(opened.id, now);
    }
  }
}

function keep(tabId: string, now: number) {
  pickedAt.delete(tabId);
  pickedAt.set(tabId, now);
  for (const oldest of pickedAt.keys()) {
    if (pickedAt.size <= KEPT) {
      break;
    }
    pickedAt.delete(oldest);
  }
}

/** Whether the person picked a tab at or after `since`, in ms. */
export function wasPickedSince(tabId: string, since: number): boolean {
  return (pickedAt.get(tabId) ?? -Infinity) >= since;
}

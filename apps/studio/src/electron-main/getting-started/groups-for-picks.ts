import { GETTING_STARTED, type GettingStartedGroup } from "./content";

/** How many groups Getting started makes at most. */
const MOST_GROUPS = 8;

/**
 * The Getting started groups, in the order the content file gives them, for
 * what this computer's To set up list has (`toSetUp`, directory slugs):
 * every group with no condition, and the one asking for the list only while
 * it has something. At most `MOST_GROUPS`.
 */
export function groupsForPicks(
  { toSetUp }: { toSetUp: readonly string[] },
  groups: readonly GettingStartedGroup[] = GETTING_STARTED.groups,
): GettingStartedGroup[] {
  return groups
    .filter((group) => group.when !== "toSetUp" || toSetUp.length > 0)
    .slice(0, MOST_GROUPS);
}

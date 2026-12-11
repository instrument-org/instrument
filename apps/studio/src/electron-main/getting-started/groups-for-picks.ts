import { GETTING_STARTED, type GettingStartedGroup } from "./content";

/** How many groups Getting started makes at most. */
const MOST_GROUPS = 4;

/**
 * The Getting started groups, in the order the content file gives them, for
 * what this computer's To set up list has (`toSetUp`) and the services of
 * the workspace's connected apps (`connected`), both directory slugs: every
 * group with no condition, the one asking for the list only while it has
 * something, and of the groups with services only the first whose services
 * meet a pick or a connected app. At most `MOST_GROUPS`.
 */
export function groupsForPicks(
  {
    connected = [],
    toSetUp,
  }: { connected?: readonly string[]; toSetUp: readonly string[] },
  groups: readonly GettingStartedGroup[] = GETTING_STARTED.groups,
): GettingStartedGroup[] {
  const used = new Set([...toSetUp, ...connected]);
  const byService = groups.find((group) =>
    group.services?.some((service) => used.has(service)),
  );
  return groups
    .filter((group) => {
      if (group.when === "toSetUp") {
        return toSetUp.length > 0;
      }
      if (group.services !== undefined) {
        return group === byService;
      }
      return true;
    })
    .slice(0, MOST_GROUPS);
}

import { GETTING_STARTED, type GettingStartedGroup } from "./content";

/**
 * The Getting started groups for what this computer's To set up list has
 * (`toSetUp`, directory slugs), in the order the content file gives them:
 * every group with no condition, the one asking for the list only while it
 * has something, and of the groups with services only the first whose
 * services meet one on the list.
 */
export function groupsForPicks(
  toSetUp: readonly string[],
  groups: readonly GettingStartedGroup[] = GETTING_STARTED.groups,
): GettingStartedGroup[] {
  const picked = new Set(toSetUp);
  const byService = groups.find((group) =>
    group.services?.some((service) => picked.has(service)),
  );
  return groups.filter((group) => {
    if (group.when === "toSetUp") {
      return picked.size > 0;
    }
    if (group.services !== undefined) {
      return group === byService;
    }
    return true;
  });
}

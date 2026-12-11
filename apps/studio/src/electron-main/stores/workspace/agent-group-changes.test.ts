import { describe, expect, it } from "vitest";

import { type WindowTabs } from "@/client/components/window/tab-model";
import { applyTabCommand } from "@/client/components/window/tab-ops";
import { applyProjectWellCommand } from "@/shared/project-wells";

import { agentGroupChange } from "./agent-group-changes";

const GROUP = "group:a";

const tabs: WindowTabs = {
  activeByGroup: { [GROUP]: "t1" },
  groups: { [GROUP]: { name: "Trip" } },
  tabs: [{ group: GROUP, href: "/settings", id: "t1", kind: "screen" }],
};

/** The group's own record and the wells after an agent's project change. */
function afterProject(state: WindowTabs, project: string | undefined) {
  const change = agentGroupChange(state, {
    group: GROUP,
    kind: "setGroupProject",
    ...(project === undefined ? {} : { project }),
  });
  if ("error" in change) {
    throw new Error(change.error);
  }
  const wells = [{ id: "project_other" }];
  return {
    own: applyTabCommand(state, { onScreen: GROUP }, change.command).state
      .groups?.[GROUP],
    wells:
      change.wells === undefined
        ? wells
        : applyProjectWellCommand(wells, change.wells),
  };
}

describe("an agent's change to a tab group's project", () => {
  it("lists the group in the project's well and pins the well", () => {
    expect(afterProject(tabs, "project_trip")).toEqual({
      own: { name: "Trip", project: "project_trip" },
      wells: [{ id: "project_other" }, { id: "project_trip" }],
    });
  });

  it("takes the group out of its project and leaves the wells as they are", () => {
    const filed = {
      ...tabs,
      groups: { [GROUP]: { name: "Trip", project: "project_trip" } },
    };
    expect(afterProject(filed, undefined)).toEqual({
      own: { name: "Trip" },
      wells: [{ id: "project_other" }],
    });
  });
});

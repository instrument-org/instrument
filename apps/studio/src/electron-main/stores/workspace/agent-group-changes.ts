import { groupLayoutOf, type WindowTabs } from "@/shared/window/tab-model";
import { type TabCommand } from "@/shared/window/tab-ops";
import {
  projectWellCommand,
  type ProjectWellCommand,
} from "@/shared/project-wells";
import { plainGroupName } from "@instrument-org/shared";
import { type Refused } from "@instrument-org/workspace/schemas";
import { type TabAct } from "@instrument-org/workspace/tabs";

/**
 * The change an agent asks of a tab group's own record, read from the tabs
 * main keeps, as the group's menu makes it: its two sides made one
 * (`joinSides`), its pin, its name, or the project whose well it is listed
 * in, with that well pinned, since a group shows in its project's well only
 * while the well is pinned (`wells`). Or why nothing changes.
 */
export function agentGroupChange(
  state: WindowTabs,
  action: Extract<
    TabAct,
    { kind: "joinSides" | "nameGroup" | "pinGroup" | "setGroupProject" }
  >,
): { command: TabCommand; wells?: ProjectWellCommand } | Refused {
  const { group } = action;
  if (!state.tabs.some((tab) => tab.group === group)) {
    return { refused: `no tab group ${group} is open.` };
  }
  if (action.kind === "joinSides") {
    return groupLayoutOf(state, group).sides.length < 2
      ? { refused: `the tab group ${group} is one side already.` }
      : { command: { args: [group], op: "joinSides" } };
  }
  if (action.kind === "setGroupProject") {
    const { project } = action;
    return {
      command: { args: [group, { project }], op: "withGroupOwn" },
      ...(project === undefined
        ? {}
        : { wells: projectWellCommand("pin", { id: project }) }),
    };
  }
  return {
    command: {
      args: [
        group,
        action.kind === "pinGroup"
          ? { pinned: action.pinned ? true : undefined }
          : {
              name:
                action.name === undefined
                  ? undefined
                  : plainGroupName(action.name),
            },
      ],
      op: "withGroupOwn",
    },
  };
}

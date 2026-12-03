import { sidebarOpenAtom } from "@/client/atoms/tab-groups";
import { rpcClient } from "@/client/rpc/client";
import { useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";

import { ProjectMark } from "./project-mark";
import { projectReadAs } from "./project-wells";
import { useShell } from "./shell-context";
import { useWindowTabs } from "./window-tabs";

/**
 * While the sidebar is closed, the mark of the project whose well the group
 * sits in, at the start of its tab strip after the sidebar toggle, so where
 * the group belongs still shows. Pressing it opens the project's page.
 * Nothing for a group in no project, or one not in use.
 */
export function GroupProjectMark({ group }: { group: string }) {
  const isSidebarOpen = useAtomValue(sidebarOpenAtom);
  const { groupOwn } = useWindowTabs();
  const shell = useShell();
  const projects =
    useQuery(rpcClient.workspace.projects.list.queryOptions()).data ?? [];
  const filed = groupOwn[group]?.project;
  if (isSidebarOpen || filed === undefined) {
    return null;
  }
  const id = projectReadAs(filed, projects);
  const project = projects.find(
    (each) => each.id === id && each.retired !== true,
  );
  if (project === undefined) {
    return null;
  }
  return (
    // The strip moves the window; the mark takes presses.
    <div className="flex shrink-0 items-center pr-1 [-webkit-app-region:no-drag]">
      <button
        aria-label={project.name}
        className="grid size-6 place-items-center rounded-md hover:bg-foreground/8"
        onClick={() => {
          shell.openProject(project.id);
        }}
        title={project.name}
        type="button"
      >
        <ProjectMark
          className="size-5 rounded-md text-[11px]"
          project={project}
        />
      </button>
    </div>
  );
}

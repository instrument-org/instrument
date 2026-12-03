import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/client/components/ui/context-menu";
import { AppWindowIcon } from "@phosphor-icons/react/AppWindow";
import { PencilSimpleIcon } from "@phosphor-icons/react/PencilSimple";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { PushPinIcon } from "@phosphor-icons/react/PushPin";
import { PushPinSlashIcon } from "@phosphor-icons/react/PushPinSlash";
import { TrashIcon } from "@phosphor-icons/react/Trash";
import { type ReactNode } from "react";

import { type Project } from "./chats";
import { PickList, PickListAction } from "./pick-list";
import { ProjectMark } from "./project-mark";

/**
 * A project's menu on right click, around its well's head and its row in
 * the side panel: its page, its details, pinning it to the sidebar or taking
 * it out, and deleting it, which Undo brings back.
 */
export function ProjectMenu({
  children,
  isPinned,
  onDelete,
  onEdit,
  onOpen,
  onTogglePin,
}: {
  children: ReactNode;
  /** Whether it is pinned to the sidebar on this computer. */
  isPinned: boolean;
  onDelete: () => void;
  onEdit: () => void;
  onOpen: () => void;
  onTogglePin: () => void;
}) {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem onSelect={onOpen}>
          <AppWindowIcon className="size-4" />
          Open Project Page
        </ContextMenuItem>
        <ContextMenuItem onSelect={onEdit}>
          <PencilSimpleIcon className="size-4" />
          Edit Project…
        </ContextMenuItem>
        <ContextMenuItem onSelect={onTogglePin}>
          {isPinned ? (
            <PushPinSlashIcon className="size-4" />
          ) : (
            <PushPinIcon className="size-4" />
          )}
          {isPinned ? "Unpin from Sidebar" : "Pin to Sidebar"}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={onDelete} variant="destructive">
          <TrashIcon className="size-4" />
          Delete Project
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** The list's id for no project, which no project has. */
const NO_PROJECT_ID = "";

/** What stands for being in no project, where a project's mark would be. */
export function NoProjectMark() {
  return (
    <span
      aria-hidden
      className="size-3 shrink-0 rounded-full border border-dashed border-foreground/40"
    />
  );
}

/**
 * No project, then every project, a check on the one that is on, and a new
 * one at the foot: the list behind a row's project control and a chat's head
 * alike, so filing is learned once. It opens on a find field whose words the
 * foot offers to make into a project.
 */
export function ProjectPickList({
  chosen,
  onNew,
  onPick,
  projects,
}: {
  /** The id of the project that is on; No project is without it. */
  chosen: string | undefined;
  /** Makes a project, named for what was typed in the find field when anything was. */
  onNew: (name: string) => void;
  onPick: (id: string | null) => void;
  projects: Project[];
}) {
  const live = projects.filter((project) => !project.retired);
  return (
    <PickList
      chosen={chosen ?? NO_PROJECT_ID}
      entries={[
        {
          icon: <NoProjectMark />,
          id: NO_PROJECT_ID,
          isNone: true,
          label: "No project",
        },
        ...live.map((project) => ({
          icon: <ProjectMark project={project} />,
          id: project.id,
          label: project.name,
        })),
      ]}
      findPlaceholder="Find or make a project"
      foot={(find) => (
        <PickListAction
          onSelect={() => {
            onNew(find);
          }}
        >
          <PlusIcon className="size-3.5 text-muted-foreground" />
          <span className="min-w-0 truncate">
            {find ? `New Project “${find}”…` : "New Project…"}
          </span>
        </PickListAction>
      )}
      onPick={(id) => {
        onPick(id === NO_PROJECT_ID ? null : id);
      }}
    />
  );
}

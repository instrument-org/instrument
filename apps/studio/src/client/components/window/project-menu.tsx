import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "@/client/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import {
  contextMenuComponents,
  dropdownMenuComponents,
  type MenuComponents,
} from "@/client/components/ui/menu-components";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import { AppWindowIcon } from "@phosphor-icons/react/AppWindow";
import { DotsThreeIcon } from "@phosphor-icons/react/DotsThree";
import { FileTextIcon } from "@phosphor-icons/react/FileText";
import { FolderOpenIcon } from "@phosphor-icons/react/FolderOpen";
import { PencilSimpleIcon } from "@phosphor-icons/react/PencilSimple";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { PushPinIcon } from "@phosphor-icons/react/PushPin";
import { PushPinSlashIcon } from "@phosphor-icons/react/PushPinSlash";
import { TrashIcon } from "@phosphor-icons/react/Trash";
import { type ReactNode } from "react";

import { type Project } from "./chats";
import { PickList, PickListAction } from "./pick-list";
import { ProjectMark } from "./project-mark";

/** What a project's menu does; a menu offers the rows it is handed a way for. */
interface ProjectMenuActions {
  /** Whether it is pinned to the sidebar on this computer. */
  isPinned: boolean;
  onDelete: () => void;
  onEdit: () => void;
  /** Opens the file its instructions are in, or makes one. */
  onEditInstructions?: (() => void) | undefined;
  onOpen?: (() => void) | undefined;
  onShowInFiles?: (() => void) | undefined;
  onTogglePin: () => void;
}

/** A project's menu rows, the same under a right click and its page's ⋯. */
function ProjectMenuItems({
  components: { Item, Separator },
  isPinned,
  onDelete,
  onEdit,
  onEditInstructions,
  onOpen,
  onShowInFiles,
  onTogglePin,
}: ProjectMenuActions & { components: MenuComponents }) {
  return (
    <>
      {onOpen && (
        <Item onSelect={onOpen}>
          <AppWindowIcon className="size-4" />
          Open Project Page
        </Item>
      )}
      <Item onSelect={onEdit}>
        <PencilSimpleIcon className="size-4" />
        Edit Project…
      </Item>
      <Item onSelect={onTogglePin}>
        {isPinned ? (
          <PushPinSlashIcon className="size-4" />
        ) : (
          <PushPinIcon className="size-4" />
        )}
        {isPinned ? "Unpin from Sidebar" : "Pin to Sidebar"}
      </Item>
      {onShowInFiles && (
        <Item onSelect={onShowInFiles}>
          <FolderOpenIcon className="size-4" />
          Show in Files
        </Item>
      )}
      {onEditInstructions && (
        <Item onSelect={onEditInstructions}>
          <FileTextIcon className="size-4" />
          Edit Instructions
        </Item>
      )}
      <Separator />
      <Item onSelect={onDelete} variant="destructive">
        <TrashIcon className="size-4" />
        Delete Project…
      </Item>
    </>
  );
}

/**
 * A project's menu on right click, around its well's head and its row in
 * the side panel: its page, its details, pinning it to the sidebar or taking
 * it out, and deleting it, which Undo brings back.
 */
export function ProjectMenu({
  children,
  ...actions
}: ProjectMenuActions & { children: ReactNode; onOpen: () => void }) {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent>
        <ProjectMenuItems components={contextMenuComponents} {...actions} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

/**
 * The same menu behind a ⋯ button, as a project's page offers it in its
 * bar: a bare glyph, as the new tab's row draws its arrows.
 */
export function ProjectMoreMenu(actions: ProjectMenuActions) {
  return (
    <DropdownMenu>
      <ToolbarTooltip label="More">
        <DropdownMenuTrigger asChild>
          <button
            aria-label="More"
            className="grid size-7 shrink-0 place-items-center rounded-md text-foreground/60 hover:bg-foreground/8 hover:text-foreground data-[state=open]:bg-foreground/8"
            type="button"
          >
            <DotsThreeIcon className="size-4" weight="bold" />
          </button>
        </DropdownMenuTrigger>
      </ToolbarTooltip>
      <DropdownMenuContent align="end" className="min-w-52">
        <ProjectMenuItems components={dropdownMenuComponents} {...actions} />
      </DropdownMenuContent>
    </DropdownMenu>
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

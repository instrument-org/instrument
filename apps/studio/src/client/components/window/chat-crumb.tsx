import { cn } from "@/client/lib/utils";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { type ReactNode } from "react";

import { ScreenMark } from "./app-chip";
import { type Project } from "./chats";
import { projectColor } from "./project-colors";
import { ProjectLineMark } from "./project-mark";
import { ProjectPicker } from "./project-picker";
import { projectTint } from "./project-tint";

/** One of the crumb's two presses, filled as the title's own two are. */
const SEGMENT =
  "flex h-8 items-center outline-none group-hover/crumb:bg-foreground/5 group-has-data-[state=open]/crumb:bg-foreground/5 hover:bg-foreground/8 focus-visible:outline-[3px] focus-visible:-outline-offset-3 focus-visible:outline-ring/50 focus-visible:[outline-style:solid]";

/** What a chat's or task's head lets go of as it narrows: the project's name. */
export const HEAD_DROPS = ["[data-project-name]"];

/**
 * What a chat is under, ahead of its title as a step of a path: its project,
 * or Chats for one in none. A press on a project's name opens the project's
 * page; on Chats, it shows every chat in the side panel, or puts it away
 * when it shows them already. The slash
 * after it turns into a caret under the pointer or the keyboard, in the same
 * space, and opens the list that files the chat elsewhere. The head drops
 * the name, marked `data-project-name`, where it doesn't fit beside the
 * title (`HEAD_DROPS`), leaving the mark alone.
 */
export function ChatCrumb({
  isPicking,
  onNewProject,
  onOpenProject,
  onPickingChange,
  onSetProject,
  onShowChats,
  project,
  projects,
}: {
  isPicking: boolean;
  onNewProject: (name?: string) => void;
  /** Opens a project's page, by its id. */
  onOpenProject: (project: string) => void;
  onPickingChange: (isPicking: boolean) => void;
  onSetProject: (project: null | string) => void;
  /** Shows every chat in the side panel. */
  onShowChats: () => void;
  /** The project the chat is filed under. */
  project: Project | undefined;
  projects: Project[];
}) {
  const name = project?.name ?? "Chats";
  const mark: ReactNode = project ? (
    <ProjectLineMark project={project} />
  ) : (
    <ScreenMark className="size-4" name="chats" />
  );
  return (
    <div className="group/crumb mr-1.5 -ml-1.5 flex h-8 min-w-0 shrink-0 items-center">
      <button
        aria-label={project ? `Open “${name}”` : "Show all chats"}
        className={cn(
          SEGMENT,
          "min-w-0 gap-1.5 rounded-l-lg pr-1 pl-1.5 text-sm",
          project
            ? "text-(--project-tint-ink) project-tint"
            : "text-muted-foreground",
        )}
        onClick={() => {
          if (project) {
            onOpenProject(project.id);
          } else {
            onShowChats();
          }
        }}
        style={project ? projectTint(projectColor(project)) : undefined}
        title={name}
        type="button"
      >
        {mark}
        <span className="max-w-40 min-w-0 truncate" data-project-name="">
          {name}
        </span>
      </button>
      <ProjectPicker
        chosen={project?.id}
        isOpen={isPicking}
        onNew={onNewProject}
        onOpenChange={onPickingChange}
        onPick={onSetProject}
        projects={projects}
      >
        <button
          aria-label="Change project"
          className={cn(
            SEGMENT,
            "group/pick w-5 shrink-0 justify-center rounded-r-lg data-[state=open]:bg-foreground/8",
          )}
          title="Change project"
          type="button"
        >
          <span
            aria-hidden
            className="text-sm text-foreground/30 group-hover/crumb:hidden group-has-focus-visible/crumb:hidden group-data-[state=open]/pick:hidden"
          >
            /
          </span>
          <CaretDownIcon className="hidden size-3 text-muted-foreground group-hover/crumb:block group-has-focus-visible/crumb:block group-data-[state=open]/pick:block" />
        </button>
      </ProjectPicker>
    </div>
  );
}

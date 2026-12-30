import { openBuiltInPage } from "@/client/atoms/page-requests";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import { SCREENS } from "@/shared/instrument-screens";
import { cn } from "@/client/lib/utils";
import { AppWindowIcon } from "@phosphor-icons/react/AppWindow";
import { CardsThreeIcon } from "@phosphor-icons/react/CardsThree";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { PushPinIcon } from "@phosphor-icons/react/PushPin";
import { type PointerEvent as ReactPointerEvent, type ReactNode } from "react";

import { type Project } from "./chats";
import { ChordHint } from "./chord-hint";
import { DROP_TONE } from "./drag/tone";
import { groupChordLabel } from "./held-chord-hints";
import { ProjectMenu } from "./project-menu";
import { projectColor } from "./project-colors";
import { ProjectMark } from "./project-mark";
import { projectTint } from "./project-tint";
import { type GroupsElsewhere } from "./project-wells";
import { useShowRightClickMenu } from "./right-click-menu";

/**
 * The Projects row, the heading over the wells: the row of the group that
 * only ever shows the Projects page, lit while that group is up, whose
 * press brings it up or opens it (`showProjects`), and whose + makes a
 * project, as a right click does.
 */
export function ProjectsHeading({
  isUp,
  onNew,
}: {
  /** Whether the Projects group is the one on screen. */
  isUp: boolean;
  onNew: () => void;
}) {
  const showMenu = useShowRightClickMenu();
  return (
    <section aria-label="Projects" className="pt-1">
      <div
        className={cn(
          "group/heading flex h-9 items-center rounded-lg pr-1.5",
          isUp
            ? "bg-card text-foreground shadow-xs ring-1 ring-black/[0.04]"
            : "text-foreground/70 hover:bg-foreground/5 hover:text-foreground",
        )}
        data-up={isUp ? "" : undefined}
        onContextMenu={(event) => {
          event.preventDefault();
          showMenu(event, [{ label: "New Project…", run: onNew }]);
        }}
      >
        <h2 className="flex min-w-0 flex-1 self-stretch">
          <button
            className="flex flex-1 items-center gap-2 rounded-lg pl-2.5 text-[13px] font-medium outline-hidden focus-visible:ring-[3px] focus-visible:ring-ring/50"
            onClick={openProjectsPage}
            type="button"
          >
            <CardsThreeIcon className="size-4" />
            Projects
          </button>
        </h2>
        <ToolbarTooltip label="New project">
          <button
            aria-label="New project"
            className="grid size-6 place-items-center rounded-md text-muted-foreground opacity-0 group-hover/heading:opacity-100 hover:bg-foreground/5 hover:text-foreground focus-visible:opacity-100"
            onClick={onNew}
            type="button"
          >
            <PlusIcon className="size-3.5" weight="bold" />
          </button>
        </ToolbarTooltip>
      </div>
    </section>
  );
}

/**
 * An empty place in the list outlined in dashes, standing where the pinned
 * groups would be while a group is held with none pinned. Ringed as a row a
 * drop goes into is (`DROP_TONE`) while what is held would be pinned there.
 */
export function EmptySlot({
  children,
  className,
  isDropInto,
}: {
  children: ReactNode;
  className?: string;
  isDropInto: boolean;
}) {
  return (
    <div
      className={cn(
        "relative flex h-10 items-center gap-2 rounded-lg px-2.5 text-xs",
        isDropInto ? [DROP_TONE, "text-foreground/70"] : "text-foreground/25",
        className,
      )}
      data-drop-into={isDropInto ? "" : undefined}
    >
      {/* Drawn rather than a dashed border, whose dashes bunch up at
          the corners: short round dashes that run evenly all the way
          round, with the corners of a group row (`rounded-lg`). */}
      {!isDropInto && (
        <svg
          aria-hidden
          className="pointer-events-none absolute inset-0 size-full overflow-visible"
        >
          <rect
            className="fill-none stroke-foreground/12"
            rx="8"
            strokeDasharray="3 4"
            strokeLinecap="round"
            style={{ height: "calc(100% - 1px)", width: "calc(100% - 1px)" }}
            x="0.5"
            y="0.5"
          />
        </svg>
      )}
      <PushPinIcon className="size-3.75 shrink-0" />
      {children}
    </div>
  );
}

function openProjectsPage() {
  openBuiltInPage(SCREENS.projects.href);
}

/**
 * A well's head: the project's mark on a tile a step deeper than the well
 * and its name, whose press folds the well or opens it again, and, folded,
 * how many groups are in it. A well with no
 * groups has nothing to fold, so its name opens the project's page as its
 * + does. After them comes how many tab groups the project has in other
 * open windows, whose press brings one of those windows forward. Its pin
 * takes it out of the sidebar, and on the well of a
 * project unpinned while its groups are open (`isPinned` false), unfilled,
 * pins it again. A right click raises the project's menu (`ProjectMenu`).
 * Ringed while a tab or a group held over it would land in it. Pressed and
 * dragged, it lifts the well into the pointer's hand (`pressWellHead`).
 */
export function WellHead({
  chord,
  count,
  elsewhere,
  isDropInto,
  isFolded,
  isPinned,
  onBringForward,
  onCloseGroups,
  onDelete,
  onEdit,
  onFold,
  onNew,
  onPress,
  onTogglePin,
  project,
}: {
  /** The group chord's number its head stands for while folded, shown while that modifier is held. */
  chord: number | undefined;
  /** How many of this window's groups are in it. */
  count: number;
  /** The groups the other open windows have in the project, where any does. */
  elsewhere: GroupsElsewhere | undefined;
  isDropInto: boolean;
  isFolded: boolean;
  isPinned: boolean;
  /** Brings forward another window with any of these groups open. */
  onBringForward: (groups: ReadonlySet<string>) => void;
  /** Closes this window's groups in it, asking first about a chat at work. */
  onCloseGroups: () => void;
  onDelete: () => void;
  onEdit: () => void;
  onFold: (folded: boolean) => void;
  /** Opens the project's page: a new chat filed under it, in a group in the well. */
  onNew: () => void;
  /** A press that may become a drag of the well. */
  onPress: (event: ReactPointerEvent<HTMLElement>) => void;
  onTogglePin: () => void;
  project: Project;
}) {
  const name = `“${project.name}”`;
  return (
    <ProjectMenu
      closeTabGroups={count > 0 ? { count, onClose: onCloseGroups } : undefined}
      fold={count > 0 ? { isFolded, onFold } : undefined}
      isPinned={isPinned}
      onDelete={onDelete}
      onEdit={onEdit}
      onNewChat={onNew}
      onTogglePin={onTogglePin}
      projectId={project.id}
    >
      <div
        className={cn(
          // Its pin ends where a pinned row's does, 10px in from the edge.
          "group/well relative flex h-8 items-center rounded-lg pr-1.5 select-none",
          isDropInto && DROP_TONE,
          chord !== undefined && "[&_[data-well-end]]:hidden",
        )}
        data-drop-into={isDropInto ? "" : undefined}
        onPointerDown={onPress}
      >
        <div className="relative flex h-full min-w-0 flex-1 items-center">
          {/* Its press reaches over all of the row up to the + (`after`). */}
          <button
            aria-expanded={count > 0 ? !isFolded : undefined}
            className="flex h-full min-w-0 items-center gap-2 pl-1 text-left text-[13px] font-semibold text-(--project-tint-ink) outline-hidden after:absolute after:inset-0"
            onClick={() => {
              if (count === 0) {
                onNew();
              } else {
                onFold(!isFolded);
              }
            }}
            type="button"
          >
            <WellName count={count} isFolded={isFolded} project={project} />
          </button>
          {elsewhere && (
            <ToolbarTooltip label={elsewhereLabel(elsewhere)}>
              <button
                className={cn(
                  COUNT_LOOK,
                  "relative -mr-1 ml-1 flex h-6 items-center gap-0.75 rounded-md px-1 hover:bg-foreground/5 hover:text-(--project-tint-ink)/80",
                )}
                data-well-elsewhere=""
                onClick={() => {
                  onBringForward(elsewhere.groups);
                }}
                type="button"
              >
                <AppWindowIcon className="size-3" />
                {elsewhere.groups.size}
              </button>
            </ToolbarTooltip>
          )}
        </div>
        <span className="flex shrink-0 items-center" data-well-end="">
          <ToolbarTooltip label={`New chat in ${name}`}>
            <button
              aria-label={`New chat in ${name}`}
              className="grid size-6 place-items-center rounded-md text-(--project-tint-ink)/80 opacity-0 group-hover/well:opacity-100 hover:bg-foreground/5 focus-visible:opacity-100"
              onClick={onNew}
              type="button"
            >
              <PlusIcon className="size-3.5" weight="bold" />
            </button>
          </ToolbarTooltip>
          <ToolbarTooltip
            label={isPinned ? "Unpin from Sidebar" : "Pin to Sidebar"}
          >
            <button
              aria-label={
                isPinned
                  ? `Unpin ${name} from Sidebar`
                  : `Pin ${name} to Sidebar`
              }
              className={cn(
                "grid size-6 place-items-center rounded-md hover:bg-foreground/5",
                isPinned
                  ? "text-(--project-tint-ink)/80"
                  : "text-(--project-tint-ink)/50 hover:text-(--project-tint-ink)/80",
              )}
              onClick={onTogglePin}
              type="button"
            >
              {isPinned ? (
                <PushPinIcon className="size-3.5" weight="fill" />
              ) : (
                <PushPinIcon className="size-3.5" />
              )}
            </button>
          </ToolbarTooltip>
        </span>
        {chord !== undefined && (
          <ChordHint className="mr-1 shrink-0">
            {groupChordLabel(chord)}
          </ChordHint>
        )}
      </div>
    </ProjectMenu>
  );
}

/** A number of tab groups on a well's head: small, and faint in the project's ink. */
const COUNT_LOOK =
  "shrink-0 text-xs font-medium text-(--project-tint-ink)/55 tabular-nums";

function elsewhereLabel({ groups, windows }: GroupsElsewhere): string {
  const count = groups.size === 1 ? "1 tab group" : `${groups.size} tab groups`;
  return `${count} in ${windows === 1 ? "another window" : "other windows"}`;
}

/** A well's head's mark, name and caret, and folded, how many groups are in it. */
function WellName({
  count,
  isFolded,
  project,
}: {
  count: number;
  isFolded: boolean;
  project: Project;
}) {
  return (
    <>
      <span className="grid size-6 shrink-0 place-items-center rounded-md bg-(--project-tint-edge)/60">
        <ProjectMark className="size-4 text-[13px]" plain project={project} />
      </span>
      <span className="truncate">{project.name}</span>
      {count > 0 && (
        <CaretDownIcon
          aria-hidden
          className={cn(
            "-ml-1 size-3 shrink-0 opacity-45 transition-transform motion-reduce:transition-none",
            isFolded && "-rotate-90",
          )}
          weight="bold"
        />
      )}
      {isFolded && count > 0 && <span className={COUNT_LOOK}>{count}</span>}
    </>
  );
}

/**
 * A well as it rides on the pointer: folded, its head on the well's ground
 * in the project's tint, as a folded well stands in the list.
 */
export function HeldWell({
  count,
  project,
}: {
  count: number;
  project: Project;
}) {
  return (
    <div
      className="rounded-xl bg-(--project-tint-surface)/40 p-1 project-tint dark:bg-(--project-tint-surface)/20"
      data-held-well=""
      style={projectTint(projectColor(project))}
    >
      <div className="flex h-8 items-center gap-2 pl-1 text-[13px] font-semibold text-(--project-tint-ink)">
        <WellName count={count} isFolded project={project} />
      </div>
    </div>
  );
}

import { openBuiltInPage } from "@/client/atoms/page-requests";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import { SCREENS } from "@/shared/instrument-screens";
import { useDotArrival } from "@/client/hooks/use-dot-arrival";
import { cn } from "@/client/lib/utils";
import { CardsThreeIcon } from "@phosphor-icons/react/CardsThree";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { PushPinIcon } from "@phosphor-icons/react/PushPin";
import { type PointerEvent as ReactPointerEvent, useState } from "react";

import { type Project } from "./chats";
import { ChordHint } from "./chord-hint";
import { DROP_TONE } from "./drag/tone";
import { groupChordLabel } from "./held-chord-hints";
import { ProjectMenu } from "./project-menu";
import { ProjectMark } from "./project-mark";
import { useShowRightClickMenu } from "./right-click-menu";
import { offsetIn } from "./sidebar-drop";

/**
 * The Projects row, the heading over the wells: the row of the group that
 * only ever shows the Projects page, lit while that group is up, whose
 * press brings it up or opens it (`showProjects`), and whose + makes a
 * project, as a right click does. With no project pinned, an empty well
 * outlined in dashes stands where the wells would be.
 */
export function ProjectsHeading({
  hasWells,
  isUp,
  onNew,
}: {
  hasWells: boolean;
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
      {!hasWells && (
        <div className="relative mb-1 flex h-10 items-center gap-2 rounded-lg px-2.5 text-xs text-foreground/25">
          {/* Drawn rather than a dashed border, whose dashes bunch up at
              the corners: short round dashes that run evenly all the way
              round, with the corners of a group row (`rounded-lg`). */}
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
          <PushPinIcon className="size-3.75 shrink-0" />
          No pinned projects
        </div>
      )}
    </section>
  );
}

function openProjectsPage() {
  openBuiltInPage(SCREENS.projects.href);
}

/**
 * A well's head: the project's mark on a tile a step deeper than the well
 * and its name, whose press folds the well or opens it again, and, folded,
 * how many groups are in it and a dot when one of them waits on the person. A well with no
 * groups has nothing to fold, so its name opens the project's page as its
 * + does. Its pin takes it out of the sidebar, and on the well of a
 * project unpinned while its groups are open (`isPinned` false), unfilled,
 * pins it again. A right click raises the project's menu (`ProjectMenu`).
 * Ringed while a tab or a group held over it would land in it. Pressed and
 * dragged, it moves among the wells, or an unpinned one among the rows
 * under New (`useWellReorder`).
 */
export function WellHead({
  chord,
  count,
  isDropInto,
  isFolded,
  isPinned,
  isWaiting,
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
  isDropInto: boolean;
  isFolded: boolean;
  isPinned: boolean;
  isWaiting: boolean;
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
  // Keyed to the waiting alone, so folding the well shows a waiting dot
  // still; only a chat that starts waiting while it is folded springs one in.
  const { dotRef } = useDotArrival(isWaiting);
  return (
    <ProjectMenu
      isPinned={isPinned}
      onDelete={onDelete}
      onEdit={onEdit}
      onOpen={onNew}
      onTogglePin={onTogglePin}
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
        <button
          aria-expanded={count > 0 ? !isFolded : undefined}
          className="flex h-full min-w-0 flex-1 items-center gap-2 pl-1 text-left text-[13px] font-semibold text-(--project-tint-ink) outline-hidden"
          onClick={() => {
            if (count === 0) {
              onNew();
            } else {
              onFold(!isFolded);
            }
          }}
          type="button"
        >
          <span className="grid size-6 shrink-0 place-items-center rounded-md bg-(--project-tint-edge)/60">
            <ProjectMark
              className="size-4 text-[13px]"
              plain
              project={project}
            />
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
          {isFolded && count > 0 && (
            <span className="shrink-0 text-xs font-medium text-(--project-tint-ink)/55 tabular-nums">
              {count}
            </span>
          )}
          {isFolded && isWaiting && (
            <span
              aria-label="Waiting on you"
              className="size-1.5 shrink-0 rounded-full bg-primary"
              ref={dotRef}
              role="img"
            />
          )}
        </button>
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

/** How far a well's head is carried before it is a drag rather than a press. */
const DRAG_PX = 4;

/** Where a well carried over the list lands: in front of a well, or after the last, and the line that shows it, in the list's px. */
interface WellLanding {
  before: string | undefined;
  line: number;
}

/**
 * What a well's head is carried among: the pinned wells, each named by its
 * project (`data-well`), or the rows under New, each named by its first
 * group (`data-loose-item`).
 */
type Among = "loose" | "wells";

/** Where a well carried to a point on screen lands among what it is carried among in `list`. */
function wellLandingAt(
  list: HTMLElement,
  y: number,
  among: Among,
): WellLanding | undefined {
  const things = [
    ...list.querySelectorAll<HTMLElement>(
      among === "wells" ? "[data-well]" : "[data-loose-item]",
    ),
  ];
  const last = things.at(-1);
  if (!last) {
    return undefined;
  }
  const next = things.find((each) => {
    const { bottom, top } = each.getBoundingClientRect();
    return y < (top + bottom) / 2;
  });
  return next
    ? {
        before: among === "wells" ? next.dataset.well : next.dataset.looseItem,
        line: offsetIn(list, next) - 3,
      }
    : { before: undefined, line: offsetIn(list, last) + last.offsetHeight + 3 };
}

/**
 * A well's head pressed and carried up or down the list, which moves a
 * pinned well among the wells alone, or an unpinned one among the rows
 * under New (`among`): never past the first or the last, and never out of
 * the sidebar. The line between the two it would land between shows while
 * it is carried; letting go moves it there (`onMove`, in front of the well
 * or the first group named, or to the end), and the press that ends a
 * carry folds nothing.
 */
export function useWellReorder(
  onMove: (id: string, before: string | undefined) => void,
  among: Among = "wells",
) {
  const [carried, setCarried] = useState<
    { id: string; landing: undefined | WellLanding } | undefined
  >();
  const press = (id: string, event: ReactPointerEvent<HTMLElement>) => {
    const head = event.currentTarget;
    const list = head.closest<HTMLElement>("[data-group-list]");
    if (event.button !== 0 || !list) {
      return;
    }
    const pointer = event.pointerId;
    const from = event.clientY;
    let isCarried = false;
    let landing: undefined | WellLanding;
    const move = (moved: PointerEvent) => {
      if (moved.pointerId !== pointer) {
        return;
      }
      if (!isCarried && Math.abs(moved.clientY - from) < DRAG_PX) {
        return;
      }
      isCarried = true;
      landing = wellLandingAt(list, moved.clientY, among);
      setCarried({ id, landing });
    };
    const end = (ended: PointerEvent) => {
      if (ended.pointerId !== pointer) {
        return;
      }
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      if (!isCarried) {
        return;
      }
      setCarried(undefined);
      // The click that ends the carry is the carry's, not the head's. A
      // carry let go where no click follows leaves the swallow until the
      // next press, which comes before that press's own click.
      const swallow = (click: MouseEvent) => {
        click.stopPropagation();
        click.preventDefault();
      };
      window.addEventListener("click", swallow, { capture: true, once: true });
      window.addEventListener(
        "pointerdown",
        () => {
          window.removeEventListener("click", swallow, { capture: true });
        },
        { capture: true, once: true },
      );
      if (ended.type === "pointerup" && landing) {
        onMove(id, landing.before);
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };
  return { carried, press };
}

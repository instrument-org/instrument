import { FOLLOWS_SLIDE } from "@/client/lib/page-width-hold";
import { useCloudWaitTitle } from "@/client/hooks/use-cloud-wait";
import { displayLocale } from "@/client/lib/display-locale";
import { openProjectDetails } from "@/client/atoms/project-details-modal";
import { FieldKeys } from "@/client/components/field-keys";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import { Button } from "@/client/components/ui/button";
import { useFindTarget } from "@/client/hooks/use-find-target";
import { leaveField } from "@/client/lib/keyboard-home";
import { cn } from "@/client/lib/utils";
import { projectWellCommand } from "@/shared/project-wells";
import { PROJECT_COLOR_HEXES } from "@instrument-org/shared/project-marks";
import { FeatherIcon } from "@phosphor-icons/react/Feather";
import { FolderDashedIcon } from "@phosphor-icons/react/FolderDashed";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/MagnifyingGlass";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { PinFillIcon } from "@/client/components/icons/two-state-icons";
import { useQuery } from "@tanstack/react-query";
import { useAtom } from "jotai";
import { type ReactNode, useRef } from "react";

import { chatListOptions } from "./chat-list-query";
import { activityLabel, byNewestChat, hasWords, type Project } from "./chats";
import { ProjectMark } from "./project-mark";
import { ProjectMenu } from "./project-menu";
import { projectTint } from "./project-tint";
import { projectReadAs, projectWellsAtom } from "./project-wells";
import { NoSearchResults } from "./search-field";
import { useShell } from "./shell-context";
import { useDeleteProject } from "./use-delete-project";
import { useMinuteClock } from "./use-minute-clock";

/** A project as its row shows it: how many chats are filed under it, and when the newest last moved. */
interface ProjectEntry {
  chats: number;
  newest: number | undefined;
  project: Project;
}

/**
 * Every project not deleted, the one whose chat moved last first and then
 * the newest made, each with its count of chats not archived and when the
 * newest of them moved. A chat filed under a folded-in second id counts for
 * the project it is read as.
 */
function useProjectEntries(): ProjectEntry[] {
  const { projects } = useShell();
  const chats = useQuery(chatListOptions()).data ?? [];
  const read = chats.flatMap((chat) =>
    chat.archived || chat.project === undefined
      ? []
      : [
          {
            lastUserMessageAt: chat.lastUserMessageAt,
            project: projectReadAs(chat.project, projects),
          },
        ],
  );
  const counts = new Map<string, { chats: number; newest: number }>();
  for (const chat of read) {
    const was = counts.get(chat.project);
    counts.set(chat.project, {
      chats: (was?.chats ?? 0) + 1,
      newest: Math.max(was?.newest ?? 0, chat.lastUserMessageAt),
    });
  }
  return byNewestChat(
    projects.filter((project) => project.retired !== true),
    read,
  ).map((project) => ({
    chats: counts.get(project.id)?.chats ?? 0,
    newest: counts.get(project.id)?.newest,
    project,
  }));
}

/**
 * The Projects page: every project, found by its name, each opening its
 * page, pinned to the sidebar or taken out of it by its pin, and the way to
 * make another.
 */
export function ProjectsPage({
  onSearch,
  q: search,
}: {
  onSearch: (q: string) => void;
  q: string;
}) {
  const shell = useShell();
  const entries = useProjectEntries();
  const found = entries.filter(({ project }) =>
    hasWords(search, [project.name]),
  );
  const searchRef = useRef<HTMLInputElement>(null);
  useFindTarget({
    anchor: searchRef,
    openFind: () => {
      searchRef.current?.focus();
      searchRef.current?.select();
    },
  });
  return (
    <div
      className="h-full min-h-0 overflow-y-auto scroll-fade-b outline-none"
      {...{ [FOLLOWS_SLIDE]: 1024 }}
      data-find-surface
      data-keyboard-home
      tabIndex={-1}
    >
      <div className="mx-auto w-full max-w-5xl px-10 pt-12 pb-20">
        <header className="flex items-center justify-between gap-4">
          <h1 className="font-serif text-3xl leading-tight font-normal tracking-tight">
            Projects
          </h1>
          <Button
            onClick={shell.newProject}
            size="sm"
            variant="outline"
            {...{ [FOLLOWS_SLIDE]: "end" }}
          >
            <PlusIcon className="size-3.5" weight="bold" />
            New Project
          </Button>
        </header>
        {entries.length === 0 ? (
          <NoProjects />
        ) : (
          <>
            {/* Stays at the top as the page scrolls, over the page's own surface. */}
            <div className="[container-type:scroll-state] sticky top-0 z-10 -mx-3 mt-3 bg-background px-3 pt-4 pb-3">
              <div className="group/search relative">
                <MagnifyingGlassIcon className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground group-focus-within/search:text-foreground" />
                <input
                  aria-label="Search projects"
                  className="h-11 w-full rounded-xl border-0 bg-card pr-24 pl-11 text-[15px] shadow-xs transition-shadow outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-brand-500/30 dark:bg-input/30"
                  onChange={(event) => {
                    onSearch(event.target.value);
                  }}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) {
                      return;
                    }
                    if (event.key !== "Escape") {
                      return;
                    }
                    // Clears the search, then hands the keyboard to the page.
                    event.preventDefault();
                    event.stopPropagation();
                    if (search === "") {
                      leaveField(event.currentTarget);
                    } else {
                      onSearch("");
                    }
                  }}
                  placeholder="Search projects"
                  ref={searchRef}
                  value={search}
                />
                {search === "" ? <FieldKeys className="right-4" /> : null}
              </div>
              {/* The fade the page scrolls under, while the search is held at the top. */}
              <div className="pointer-events-none absolute inset-x-0 top-full hidden h-4 bg-linear-to-b from-background [@container_scroll-state(stuck:top)]:block" />
            </div>
            {found.length === 0 ? (
              <NoSearchResults
                className="mt-10"
                onClear={() => {
                  onSearch("");
                }}
                words={search}
              />
            ) : (
              <ul
                aria-label="Projects"
                className="mt-1 divide-y divide-border rounded-xl bg-card shadow-xs"
              >
                {found.map((entry) => (
                  <ProjectRow key={entry.project.id} {...entry} />
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/**
 * The page with no project yet: three tiles held as a hand of cards, close to
 * gray with a hint of a project's color, the two behind fanned out from under
 * the front one so only their outer corners show. They arrive tucked in a
 * little closer and open out once, slowly, as the page appears.
 */
function NoProjects() {
  const cloudWait = useCloudWaitTitle();
  return (
    <div className="mt-7 flex flex-col items-center rounded-2xl bg-black/2 px-6 pt-10 pb-11 dark:bg-white/3">
      <div
        aria-hidden
        className="relative mb-5 grid size-14 place-items-center"
      >
        {/* Drawn at their own size rather than scaled down, which left the
            feather and the front tile's edges between pixels. */}
        <HintTile
          className="absolute size-12 -translate-x-4 -rotate-12 rounded-xl shadow-xs-soft transition-[translate,rotate] delay-100 duration-700 ease-out motion-reduce:transition-none starting:-translate-x-2 starting:-rotate-4"
          color={PROJECT_COLOR_HEXES["deep-violet"]}
        />
        <HintTile
          className="absolute size-12 translate-x-4 rotate-12 rounded-xl shadow-xs-soft transition-[translate,rotate] delay-100 duration-700 ease-out motion-reduce:transition-none starting:translate-x-2 starting:rotate-4"
          color={PROJECT_COLOR_HEXES["deep-blue"]}
        />
        <HintTile
          className="relative grid size-14 place-items-center rounded-2xl shadow-md-soft"
          color={PROJECT_COLOR_HEXES["deep-teal"]}
        >
          <FeatherIcon
            className="size-6 text-(--project-tint-ink)/60"
            weight="fill"
          />
        </HintTile>
      </div>
      <p className="text-sm font-medium text-foreground/80">
        {cloudWait ?? "No projects yet"}
      </p>
      {cloudWait === undefined && (
        <p className="mt-1.5 text-center text-[13px] leading-6 text-muted-foreground/70">
          Use projects to keep chats, files, and instructions in one place.
        </p>
      )}
    </div>
  );
}

/**
 * A tile in a card's color with a tenth of a project's mixed in, gray at a
 * glance and a color on a second look, edged in a fainter line than a card's.
 */
function HintTile({
  children,
  className,
  color,
}: {
  children?: ReactNode;
  className: string;
  color: string;
}) {
  return (
    <span
      className={cn(
        "bg-[color-mix(in_oklab,var(--project-tint-base)_10%,var(--card))] inset-ring inset-ring-border/60 project-tint",
        className,
      )}
      style={projectTint(color)}
    >
      {children}
    </span>
  );
}

/** What a row says of a primary folder that is not here, in the words the project's page uses (`MissingFolder`). */
const FOLDER_MISSING_LABELS = {
  notFound: "Folder not found",
  notOnThisComputer: "Folder not on this computer",
} as const satisfies Record<NonNullable<Project["folderMissing"]>, string>;

/**
 * One project: its mark and name, how many chats it has and when the newest
 * moved, where its folder is not here, and its pin, filled while it is pinned to the sidebar on this
 * computer and shown on hover while it is not. A press opens the project's
 * page; a right click raises the project's menu (`ProjectMenu`).
 */
function ProjectRow({ chats, newest, project }: ProjectEntry) {
  const shell = useShell();
  const now = useMinuteClock();
  const [wells, changeWells] = useAtom(projectWellsAtom);
  const deleteProject = useDeleteProject();
  const isPinned = wells?.some((well) => well.id === project.id) === true;
  const name = `“${project.name}”`;
  const open = () => {
    shell.openProject(project.id);
  };
  const togglePin = () => {
    changeWells(
      projectWellCommand(isPinned ? "unpin" : "pin", { id: project.id }),
    );
  };
  const count =
    chats === 0
      ? "No chats yet"
      : chats === 1
        ? "1 chat"
        : `${chats.toLocaleString(displayLocale)} chats`;
  return (
    <ProjectMenu
      isPinned={isPinned}
      onDelete={() => {
        deleteProject(project);
      }}
      onEdit={() => {
        openProjectDetails(project.id);
      }}
      onNewChat={open}
      onTogglePin={togglePin}
      projectId={project.id}
    >
      <li className="group/row flex items-center gap-2 pr-3 first:rounded-t-xl last:rounded-b-xl hover:bg-foreground/3">
        <button
          className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-4 text-left outline-hidden focus-visible:ring-2 focus-visible:ring-ring/50"
          onClick={open}
          type="button"
        >
          <ProjectMark
            className="size-8 rounded-lg text-base"
            project={project}
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">
              {project.name}
            </span>
            <span className="block truncate text-xs text-muted-foreground tabular-nums">
              {newest === undefined
                ? count
                : `${count} · ${activityLabel(new Date(newest), now)}`}
            </span>
          </span>
          {project.folderMissing !== undefined && (
            <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
              <FolderDashedIcon aria-hidden className="size-3.5" />
              {FOLDER_MISSING_LABELS[project.folderMissing]}
            </span>
          )}
        </button>
        <ToolbarTooltip
          label={isPinned ? "Unpin from Sidebar" : "Pin to Sidebar"}
        >
          <button
            aria-label={
              isPinned ? `Unpin ${name} from Sidebar` : `Pin ${name} to Sidebar`
            }
            aria-pressed={isPinned}
            className={cn(
              "grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-foreground/5 hover:text-foreground focus-visible:opacity-100",
              !isPinned && "opacity-0 group-hover/row:opacity-100",
            )}
            onClick={togglePin}
            type="button"
          >
            <PinFillIcon className="size-4" isFilled={isPinned} />
          </button>
        </ToolbarTooltip>
      </li>
    </ProjectMenu>
  );
}

import { stripMarkdown } from "@instrument-org/shared/strip-markdown";
import { shownName, displayHostPath } from "@instrument-org/shared";
import { fileLine } from "@/client/components/toast-leads";
import { openProjectDetails } from "@/client/atoms/project-details-modal";
import { refreshProjects } from "@/client/hooks/use-refresh-projects-on-change";
import { FolderTrail } from "@/client/components/folder-trail";
import { Markdown } from "@/client/components/markdown";
import { Prose } from "@/client/components/prose";
import { Button } from "@/client/components/ui/button";
import { WindowContext } from "@/client/components/window/context";
import { useScreenLink } from "@/client/hooks/use-screen-link";
import { computerFolderOptions } from "@/client/lib/live-computer-folder";
import { displayPath } from "@/client/lib/path-utils";
import { toast } from "@/client/lib/toast";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { fileHref, folderHref } from "@/shared/computer-href";
import { projectWellCommand } from "@/shared/project-wells";
import { safe } from "@orpc/client";
import {
  type ComputerListing,
  WINDOW_ID,
} from "@instrument-org/workspace/client";
import { ArrowRightIcon } from "@phosphor-icons/react/ArrowRight";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { PencilSimpleIcon } from "@phosphor-icons/react/PencilSimple";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAtom } from "jotai";
import { useContext, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { chatListOptions } from "./chat-list-query";
import { useShowChatGroup } from "./chat-group";
import { byLastUserMessage, type Project } from "./chats";
import { RecentChatRow } from "./chats-mark";
import { useDeleteChat } from "./delete-chat";
import { pressShortcut } from "./drag/press-bookmark";
import { FileMark } from "./file-mark";
import { FolderMark } from "./folder-mark";
import { useGroupTab } from "./group-tab";
import { pickFolder } from "./project-dialog";
import {
  type ProjectDetails,
  useEditInstructions,
  useProjectDetails,
} from "./project-folder";
import { projectColor } from "./project-colors";
import { ProjectMark } from "./project-mark";
import { ProjectMoreMenu } from "./project-menu";
import { projectTint } from "./project-tint";
import { projectReadAs, projectWellsAtom } from "./project-wells";
import { useShell } from "./shell-context";
import { useDeleteProject } from "./use-delete-project";
import { chatHref } from "@/shared/window/window-href";
import { useWindowTabs } from "./window-tabs";

/** How many of its chats the page lists before Show all, newest first. */
const CHATS_SHOWN = 8;
/** How many of the folder's files the page lists, newest first. */
const FILES_SHOWN = 5;

/**
 * A project's page: a new chat whose tab's address names the project
 * (`projectPageOf`), filed under it. Over its box, the project's mark and name and
 * where its folder is, then its instructions; in the bar over the page, the
 * project's menu (`ProjectMoreMenu`). What the page opens of the project's
 * own (its instructions, its folder) opens beside it (`onOpenBeside`).
 */
export function ProjectPageHead({
  onOpenBeside,
  project,
}: {
  onOpenBeside: (href: string) => void;
  project: Project;
}) {
  const details = useProjectDetails(project.id);
  const [wells, changeWells] = useAtom(projectWellsAtom);
  const deleteProject = useDeleteProject();
  const rowTail = useContext(WindowContext)?.rowTail;
  const isPinned = wells?.some((well) => well.id === project.id) === true;
  const folder = details?.missing === true ? undefined : details?.folder;
  const editInstructions = useEditInstructions(
    project.id,
    details,
    onOpenBeside,
  );
  return (
    <div
      className="flex w-full flex-col gap-6 project-tint"
      style={projectTint(projectColor(project))}
    >
      <div className="flex w-full items-center gap-4">
        <span className="grid size-14 shrink-0 place-items-center rounded-2xl bg-(--project-tint-edge)/60">
          <ProjectMark
            className="size-9 text-[28px]"
            plain
            project={project}
            size="lg"
          />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <h1 className="truncate font-serif text-3xl leading-tight font-normal tracking-[-0.03em] text-(--project-tint-ink)">
            {project.name}
          </h1>
          {folder !== undefined && (
            <span className="flex min-w-0 items-center gap-1.5 text-[13px] font-medium text-foreground/80">
              <FolderMark path={folder} />
              <FolderTrail
                className="min-w-0 flex-1"
                muteParents
                onOpenFolder={(hostPath) => {
                  onOpenBeside(folderHref(hostPath));
                }}
                path={folder}
              />
            </span>
          )}
        </div>
      </div>
      {folder !== undefined && (
        <Instructions onEdit={editInstructions} words={details?.instructions} />
      )}
      {rowTail &&
        createPortal(
          <ProjectMoreMenu
            isPinned={isPinned}
            onDelete={() => {
              deleteProject(project);
            }}
            onEdit={() => {
              openProjectDetails(project.id);
            }}
            onEditInstructions={
              folder === undefined ? undefined : editInstructions
            }
            onShowInFiles={
              folder === undefined
                ? undefined
                : () => {
                    onOpenBeside(folderHref(folder));
                  }
            }
            onTogglePin={() => {
              changeWells(
                projectWellCommand(isPinned ? "unpin" : "pin", {
                  id: project.id,
                }),
              );
            }}
          />,
          rowTail,
        )}
    </div>
  );
}

/**
 * What a project's page shows under its box: its chats, newest first, and
 * beside them the newest files in its folder, or where that folder was while
 * it is missing, then the project's other folders. A file or a folder opens
 * beside the page (`onOpenBeside`).
 */
export function ProjectPageParts({
  onOpenBeside,
  project,
  tabId,
}: {
  onOpenBeside: (href: string) => void;
  project: Project;
  tabId: string;
}) {
  const details = useProjectDetails(project.id);
  if (details === undefined) {
    return null;
  }
  const folder = details.missing ? undefined : details.folder;
  const otherFolders = details.folders ?? [];
  return (
    <div className="grid w-full grid-cols-1 gap-8 pb-10 @2xl/app-content:grid-cols-[3fr_2fr]">
      <ProjectChats project={project} tabId={tabId} />
      <div className="flex min-w-0 flex-col gap-5">
        {folder === undefined ? (
          <section aria-label="Files" className="flex min-w-0 flex-col">
            <PartHeading>Files</PartHeading>
            <MissingFolder details={details} projectId={project.id} />
          </section>
        ) : (
          <ProjectFiles folder={folder} onOpenBeside={onOpenBeside} />
        )}
        {otherFolders.length > 0 && (
          <section aria-label="Other folders" className="flex min-w-0 flex-col">
            <PartHeading>Other folders</PartHeading>
            {otherFolders.map(({ path }) => (
              <PathRow
                key={path}
                kind="folder"
                name={shownName(path)}
                onOpenBeside={onOpenBeside}
                path={path}
                title={displayPath(path)}
              />
            ))}
          </section>
        )}
      </div>
    </div>
  );
}

/**
 * The project's instructions, the start of them as a quote with Edit
 * Instructions; with none, Create Instructions, which writes an empty
 * `AGENTS.md` in the folder. Either opens the file beside the page.
 */
function Instructions({
  onEdit,
  words,
}: {
  onEdit: () => Promise<void>;
  words: string | undefined;
}) {
  if (!words) {
    return (
      <div>
        <Button
          onClick={() => {
            void onEdit();
          }}
          size="sm"
          variant="outline"
        >
          <PlusIcon />
          Create Instructions
        </Button>
      </div>
    );
  }
  return (
    <section
      aria-label="Instructions"
      className="flex min-w-0 flex-col items-start gap-2.5 border-l-2 border-(--project-tint-ink)/20 pl-4"
    >
      <InstructionsPreview words={words} />
      <Button
        onClick={() => {
          void onEdit();
        }}
        size="sm"
        variant="outline"
      >
        <PencilSimpleIcon />
        Edit Instructions
      </Button>
    </section>
  );
}

/** The most of the instructions the preview draws, past what it has room for. */
const PREVIEW_CHARS = 2000;
const PREVIEW_MAX_HEIGHT_PX = 160;

/**
 * The start of the instructions as they read, fading out where they go on. A
 * picture of the file, so nothing in it answers a press: a link in it can be
 * to a file by its path from the folder, which only the file itself opens.
 */
function InstructionsPreview({ words }: { words: string }) {
  const [isCut, setIsCut] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const start = words.slice(0, PREVIEW_CHARS);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }
    const measure = () => {
      setIsCut(element.offsetHeight > PREVIEW_MAX_HEIGHT_PX);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);
  return (
    <div
      aria-label={stripMarkdown(start)}
      className={cn(
        "w-full overflow-clip",
        isCut && "mask-b-from-[calc(100%-2.5rem)]",
      )}
      role="img"
      style={{ maxHeight: PREVIEW_MAX_HEIGHT_PX }}
    >
      <div className="flow-root" ref={ref}>
        <Prose
          className="max-w-none text-foreground/85 *:first:mt-0 *:last:mb-0"
          headings="card"
          inert
          size="xs"
        >
          <Markdown hideImages markdown={start} />
        </Prose>
      </div>
    </div>
  );
}

/**
 * Where a project's folder was, when it is gone from this computer or was
 * never here, with Locate… to pick it.
 */
function MissingFolder({
  details,
  projectId,
}: {
  details: ProjectDetails;
  projectId: string;
}) {
  const queryClient = useQueryClient();
  const locate = async () => {
    const folder = await pickFolder("Locate");
    if (folder === undefined) {
      return;
    }
    const [error] = await safe(
      rpcClient.workspace.projects.update.call({ folder, projectId }),
    );
    if (error) {
      toast.error("Couldn’t use that folder", {
        cause: error,
        line: fileLine({ isFolder: true, path: folder }),
      });
      return;
    }
    void refreshProjects(queryClient);
  };
  const shown = details.hints?.shownPath;
  const was =
    details.folder === undefined
      ? shown === undefined
        ? details.hints?.folderName
        : displayHostPath(`~/${shown}`, undefined)
      : displayPath(details.folder);
  return (
    <section
      aria-label="Folder"
      className="flex flex-col items-start gap-2.5 rounded-xl border border-dashed border-foreground/20 px-3 py-2.5"
    >
      <div className="flex max-w-full min-w-0 flex-col gap-0.5">
        <p className="text-sm font-medium">
          {details.folder === undefined
            ? "Folder not on this computer"
            : "Folder not found"}
        </p>
        {was !== undefined && (
          <p className="text-[13px] wrap-break-word text-muted-foreground">
            It was at {was}
          </p>
        )}
      </div>
      <Button
        onClick={() => {
          void locate();
        }}
        size="sm"
        variant="outline"
      >
        Locate…
      </Button>
    </section>
  );
}

/** A part's name over its rows; with `opens`, a button that opens the whole of it, as a side panel section's name is. */
function PartHeading({
  children,
  opens,
}: {
  children: string;
  opens?: ReturnType<typeof useScreenLink>;
}) {
  return (
    <h2 className="mb-1 flex text-[13px] font-medium text-muted-foreground">
      {opens ? (
        <button
          className="group/heading flex cursor-default items-center gap-0.5 rounded-md px-2 hover:bg-foreground/6 hover:text-foreground"
          type="button"
          {...opens}
        >
          {children}
          <CaretRightIcon className="size-3 opacity-60 group-hover/heading:opacity-100" />
        </button>
      ) : (
        <span className="px-2">{children}</span>
      )}
    </h2>
  );
}

/** A part with nothing in it yet, in words where its rows would be. */
function NothingYet({ children }: { children: string }) {
  return (
    <p className="flex h-7 items-center px-2 text-[13px] text-muted-foreground">
      {children}
    </p>
  );
}

/**
 * The project's chats not archived, newest first, a chat filed under a
 * folded-in second id included. A chat open in a group brings that group
 * up; any other opens in the page's tab. With none, its heading over No
 * chats yet, so the files keep their column beside it.
 */
function ProjectChats({ project, tabId }: { project: Project; tabId: string }) {
  const shell = useShell();
  const groupTab = useGroupTab();
  const windowTabs = useWindowTabs();
  const showChatGroup = useShowChatGroup();
  const deleteChat = useDeleteChat();
  const [isAllShown, setAllShown] = useState(false);
  const chats = byLastUserMessage(
    (useQuery(chatListOptions()).data ?? []).filter(
      (chat) =>
        !chat.archived &&
        chat.project !== undefined &&
        projectReadAs(chat.project, shell.projects) === project.id,
    ),
  );
  if (chats.length === 0) {
    return (
      <section aria-label="Chats" className="flex min-w-0 flex-col">
        <PartHeading>Chats</PartHeading>
        <NothingYet>No chats yet</NothingYet>
      </section>
    );
  }
  const shown = isAllShown ? chats : chats.slice(0, CHATS_SHOWN);
  return (
    <section aria-label="Chats" className="flex min-w-0 flex-col">
      <PartHeading>Chats</PartHeading>
      {shown.map((chat) => (
        <RecentChatRow
          chat={chat}
          isProjectShown={false}
          key={chat.id}
          onDelete={() => {
            deleteChat(chat);
          }}
          onOpen={() => {
            const from = groupTab?.group;
            if (!showChatGroup(chat.id, from === undefined ? {} : { from })) {
              windowTabs.visitHref(tabId, chatHref(chat.id));
            }
          }}
          onPress={(event) => {
            pressShortcut(event, {
              href: chatHref(chat.id),
              title: chat.title,
            });
          }}
        />
      ))}
      {chats.length > shown.length && (
        <button
          className={ROW_TEXT}
          onClick={() => {
            setAllShown(true);
          }}
          type="button"
        >
          <span className="grid size-4 shrink-0 place-items-center">
            <ArrowRightIcon className="size-3.5" />
          </span>
          Show all {chats.length}
        </button>
      )}
    </section>
  );
}

const ROW =
  "flex h-7 w-full min-w-0 cursor-default items-center gap-2 rounded-lg px-2 text-left text-[13px] text-foreground/85 hover:bg-foreground/6 hover:text-foreground";

/** A row that is only words: Show all. */
const ROW_TEXT = cn(ROW, "text-muted-foreground");

/**
 * The newest files and folders in the project's folder, the ones it hides
 * left out, under a heading that opens the folder. No files yet once the
 * folder is read and has none.
 */
function ProjectFiles({
  folder,
  onOpenBeside,
}: {
  folder: string;
  onOpenBeside: (href: string) => void;
}) {
  const href = folderHref(folder);
  const opens = useScreenLink(href, {
    open: () => {
      onOpenBeside(href);
    },
    title: shownName(folder),
  });
  const listing = useQuery(
    computerFolderOptions({ id: WINDOW_ID, path: folder }, { follow: true }),
  ).data;
  const entries =
    listing?.kind === "listing"
      ? listing.entries
          .filter((entry) => !entry.name.startsWith("."))
          .toSorted((a, b) => (b.modifiedAt ?? 0) - (a.modifiedAt ?? 0))
          .slice(0, FILES_SHOWN)
      : [];
  return (
    <section aria-label="Files" className="flex min-w-0 flex-col">
      <PartHeading opens={opens}>Files</PartHeading>
      {listing?.kind === "listing" && entries.length === 0 && (
        <NothingYet>No files yet</NothingYet>
      )}
      {entries.map((entry) => (
        <PathRow
          key={entry.path}
          kind={entry.kind}
          name={entry.name}
          onOpenBeside={onOpenBeside}
          path={entry.path}
        />
      ))}
    </section>
  );
}

/** A file or a folder by its name, opening beside the page. */
function PathRow({
  kind,
  name,
  onOpenBeside,
  path,
  title,
}: {
  kind: ComputerListing["entries"][number]["kind"];
  name: string;
  onOpenBeside: (href: string) => void;
  path: string;
  /** Said on hover, for what the name leaves out. */
  title?: string;
}) {
  const href = kind === "folder" ? folderHref(path) : fileHref(path);
  const link = useScreenLink(href, {
    open: () => {
      onOpenBeside(href);
    },
    title: name,
  });
  return (
    <button className={ROW} title={title} {...link} type="button">
      <span className="flex size-4 shrink-0 items-center justify-center">
        {kind === "folder" ? (
          <FolderMark path={path} />
        ) : (
          <FileMark className="size-4" hostPath={path} name={name} />
        )}
      </span>
      <span className="min-w-0 flex-1 truncate">{name}</span>
    </button>
  );
}

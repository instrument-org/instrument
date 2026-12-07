import { openProjectDetails } from "@/client/atoms/project-details-modal";
import { FolderTrail } from "@/client/components/folder-trail";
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
  PROJECT_FILE_NAME,
  WINDOW_ID,
} from "@instrument-org/workspace/client";
import { ArrowRightIcon } from "@phosphor-icons/react/ArrowRight";
import { PencilSimpleIcon } from "@phosphor-icons/react/PencilSimple";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAtom } from "jotai";
import { useContext, useState } from "react";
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
import { joinHostPath } from "./host-path";
import { pickFolder } from "./project-dialog";
import { projectColor } from "./project-colors";
import { ProjectMark } from "./project-mark";
import { ProjectMoreMenu } from "./project-menu";
import { projectTint } from "./project-tint";
import { projectReadAs, projectWellsAtom } from "./project-wells";
import { useShell } from "./shell-context";
import { useDeleteProject } from "./use-delete-project";
import { chatHref } from "./window-href";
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
      {details !== undefined &&
        (folder === undefined ? (
          <MissingFolder details={details} projectId={project.id} />
        ) : (
          <Instructions
            onEdit={editInstructions}
            words={details.instructions}
          />
        ))}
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
 * the newest files in its folder, while the folder is here and has any.
 */
export function ProjectPageParts({
  project,
  tabId,
}: {
  project: Project;
  tabId: string;
}) {
  const details = useProjectDetails(project.id);
  if (details === undefined) {
    return null;
  }
  const folder = details.missing ? undefined : details.folder;
  return (
    <div className="grid w-full grid-cols-1 gap-8 pb-10 @2xl/app-content:grid-cols-[3fr_2fr]">
      <ProjectChats project={project} tabId={tabId} />
      {folder !== undefined && <ProjectFiles folder={folder} tabId={tabId} />}
    </div>
  );
}

type ProjectDetails = NonNullable<ReturnType<typeof useProjectDetails>>;

/** The project whole, as its page shows it (`projects.get`): its folder, its instructions, whether the folder is missing. */
function useProjectDetails(projectId: string) {
  return (
    useQuery(
      rpcClient.workspace.projects.get.queryOptions({ input: { projectId } }),
    ).data ?? undefined
  );
}

/** Opens a screen in the page's own tab, as a new tab's links do, or where a Command or middle click asks. */
function usePageLink(tabId: string, href: string, title: string) {
  const windowTabs = useWindowTabs();
  return useScreenLink(href, {
    open: () => {
      windowTabs.visitHref(tabId, href);
    },
    title,
  });
}

/**
 * Opens the project's instructions beside its page: the file they are in,
 * or, with none written, an empty `AGENTS.md` made in its folder.
 */
function useEditInstructions(
  projectId: string,
  details: ProjectDetails | undefined,
  onOpenBeside: (href: string) => void,
) {
  const queryClient = useQueryClient();
  return async () => {
    const folder = details?.missing === true ? undefined : details?.folder;
    if (folder === undefined) {
      return;
    }
    if (details?.instructions) {
      onOpenBeside(
        fileHref(
          joinHostPath(folder, details.instructionsFile ?? PROJECT_FILE_NAME),
        ),
      );
      return;
    }
    const [error, made] = await safe(
      rpcClient.workspace.projects.createInstructions.call({ projectId }),
    );
    if (error) {
      toast.error("Couldn’t create the instructions", { cause: error });
      return;
    }
    void queryClient.invalidateQueries({
      queryKey: rpcClient.workspace.projects.key(),
    });
    onOpenBeside(fileHref(made.path));
  };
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
      <p className="line-clamp-4 w-full text-[15px] leading-relaxed wrap-break-word whitespace-pre-line text-foreground/85">
        {words}
      </p>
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
      toast.error("Couldn’t use that folder", { cause: error });
      return;
    }
    void queryClient.invalidateQueries({
      queryKey: rpcClient.workspace.projects.key(),
    });
  };
  const shown = details.hints?.shownPath;
  const was =
    details.folder === undefined
      ? shown === undefined
        ? details.hints?.folderName
        : `~/${shown}`
      : displayPath(details.folder);
  return (
    <section
      aria-label="Folder"
      className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-dashed border-foreground/20 px-4 py-3"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="text-sm font-medium">
          {details.folder === undefined
            ? "Folder not on this computer"
            : "Folder not found"}
        </p>
        {was !== undefined && (
          <p className="truncate text-[13px] text-muted-foreground">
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

/** A part's name over its rows. */
function PartHeading({ children }: { children: string }) {
  return (
    <h2 className="mb-1 px-2 text-[13px] font-medium text-muted-foreground">
      {children}
    </h2>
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
        <p className="flex h-7 items-center px-2 text-[13px] text-muted-foreground">
          No chats yet
        </p>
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
 * left out, each opening in the page's tab. Nothing while it has none.
 */
function ProjectFiles({ folder, tabId }: { folder: string; tabId: string }) {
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
  if (entries.length === 0) {
    return null;
  }
  return (
    <section aria-label="Files" className="flex min-w-0 flex-col">
      <PartHeading>Files</PartHeading>
      {entries.map((entry) => (
        <FileRow entry={entry} key={entry.path} tabId={tabId} />
      ))}
    </section>
  );
}

function FileRow({
  entry,
  tabId,
}: {
  entry: ComputerListing["entries"][number];
  tabId: string;
}) {
  const href =
    entry.kind === "folder" ? folderHref(entry.path) : fileHref(entry.path);
  const link = usePageLink(tabId, href, entry.name);
  return (
    <button className={ROW} {...link} type="button">
      <span className="flex size-4 shrink-0 items-center justify-center">
        {entry.kind === "folder" ? (
          <FolderMark path={entry.path} />
        ) : (
          <FileMark
            className="size-4"
            hostPath={entry.path}
            name={entry.name}
          />
        )}
      </span>
      <span className="min-w-0 flex-1 truncate">{entry.name}</span>
    </button>
  );
}

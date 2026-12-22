import { ProjectLead } from "@/client/components/toast-leads";
import { dismissalKey } from "@/client/lib/dismissal-keys";
import { useDismissals } from "@/client/lib/dismissals";
import { BAR_MOTION } from "@/client/lib/motion";
import { toast } from "@/client/lib/toast";
import { UNDO_LABEL } from "@/client/lib/undo-toast";
import { rpcClient } from "@/client/rpc/client";
import { type ChatId } from "@instrument-org/workspace/client";
import { XIcon } from "@phosphor-icons/react/X";
import { useQuery } from "@tanstack/react-query";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef } from "react";

import { chatListOptions } from "./chat-list-query";
import { type Project } from "./chats";
import { useGroupTab } from "./group-tab";
import { projectColor } from "./project-colors";
import { ProjectMark } from "./project-mark";
import { projectTint } from "./project-tint";
import { projectReadAs } from "./project-wells";
import { useSetChatProject } from "./use-set-chat-project";
import { useWindowTabs } from "./window-tabs";

const NO_PROJECTS: readonly Project[] = [];

/**
 * The project a chat is offered: the one whose well its group sits in, when
 * that is a project in use and the chat is filed under another or none,
 * and the person has not turned that offer down. A second id folded into a
 * project is read as that project on both sides.
 */
export function offeredProject({
  chatProject,
  declined,
  groupProject,
  projects,
}: {
  chatProject: string | undefined;
  /** The project an offer to this chat was turned down for. */
  declined: string | undefined;
  groupProject: string | undefined;
  projects: readonly Project[];
}): Project | undefined {
  if (groupProject === undefined) {
    return undefined;
  }
  const id = projectReadAs(groupProject, projects);
  const project = projects.find(
    (each) => each.id === id && each.retired !== true,
  );
  if (
    project === undefined ||
    declined === id ||
    (chatProject !== undefined && projectReadAs(chatProject, projects) === id)
  ) {
    return undefined;
  }
  return project;
}

/** The project the chat is offered now (`offeredProject`), and what turning it down writes. */
export function useProjectOffer(chatId: ChatId) {
  const projects =
    useQuery(rpcClient.workspace.projects.list.queryOptions()).data ??
    NO_PROJECTS;
  const group = useGroupTab()?.group;
  const { groupOwn } = useWindowTabs();
  const chat = (useQuery(chatListOptions()).data ?? []).find(
    (each) => each.id === chatId,
  );
  const { dismiss, dismissals } = useDismissals();
  const declinedKey = dismissalKey.projectOffer(chatId);
  const project =
    chat === undefined || dismissals === undefined
      ? undefined
      : offeredProject({
          chatProject: chat.project,
          declined: dismissals[declinedKey]?.about,
          groupProject:
            group === undefined ? undefined : groupOwn[group]?.project,
          projects,
        });
  return { chat, declinedKey, dismiss, project };
}

/**
 * A slim row over a chat's box offering to file the chat under the project
 * whose well its group sits in (`offeredProject`): Add for a chat with no
 * project, Move for one filed elsewhere. It goes when the person answers,
 * presses ×, or sends, which leaves the chat where it is, folding away
 * (`BAR_MOTION`). An answer shows a toast whose Undo puts the chat back
 * where it was and turns the offer down, so it does not come straight back.
 */
export function ProjectOffer({ chatId }: { chatId: ChatId }) {
  const { chat, declinedKey, dismiss, project } = useProjectOffer(chatId);
  const setChatProject = useSetChatProject();
  const isReduced = useReducedMotion() === true;
  const decline = () => {
    if (project !== undefined) {
      dismiss(declinedKey, project.id);
    }
  };
  // A message sent while the offer is up answers it with no: the offer
  // keeps when the chat was last sent to as it came up.
  const sentAt = chat?.lastUserMessageAt;
  const offered = project?.id;
  const shown = useRef<{ offered: string; sentAt: number | undefined }>(
    undefined,
  );
  useEffect(() => {
    if (offered === undefined) {
      shown.current = undefined;
      return;
    }
    if (shown.current?.offered !== offered) {
      shown.current = { offered, sentAt };
      return;
    }
    if (sentAt !== shown.current.sentAt) {
      dismiss(declinedKey, offered);
    }
  }, [declinedKey, dismiss, offered, sentAt]);
  const verb = chat?.project === undefined ? "Add" : "Move";
  const accept = () => {
    if (project === undefined || chat === undefined) {
      return;
    }
    const was = chat.project ?? null;
    const offeredId = project.id;
    setChatProject(chatId, offeredId);
    toast(`${verb === "Add" ? "Added" : "Moved"} to “${project.name}”`, {
      lead: <ProjectLead project={project} />,
      line: chat.title,
      action: {
        label: UNDO_LABEL,
        onClick: () => {
          dismiss(declinedKey, offeredId);
          setChatProject(chatId, was);
        },
      },
    });
  };
  return (
    <AnimatePresence initial={false}>
      {project !== undefined && chat !== undefined && (
        <motion.div
          animate={{ height: "auto", opacity: 1 }}
          className="mx-3 -mb-px overflow-hidden"
          exit={{ height: 0, opacity: 0 }}
          initial={{ height: 0, opacity: 0 }}
          key={project.id}
          transition={isReduced ? { duration: 0 } : BAR_MOTION}
        >
          <div
            className="flex h-9 items-center gap-2 rounded-t-xl border border-b-0 border-(--project-tint-edge) bg-(--project-tint-surface)/50 pr-1.5 pl-3 text-[13px] project-tint"
            role="group"
            aria-label={`${verb} to ${project.name}`}
            style={projectTint(projectColor(project))}
          >
            <ProjectMark project={project} />
            <span className="min-w-0 flex-1 truncate text-foreground/80">
              {verb} this chat to {project.name}?
            </span>
            <button
              className="rounded-md bg-background px-2 py-0.5 text-[12.5px] font-medium text-(--project-tint-ink) shadow-xs ring-1 ring-black/[0.06] hover:bg-background/80"
              onClick={accept}
              type="button"
            >
              {verb}
            </button>
            <button
              aria-label="Dismiss"
              className="grid size-6 place-items-center rounded-md text-foreground/45 hover:bg-foreground/5 hover:text-foreground/70"
              onClick={decline}
              type="button"
            >
              <XIcon className="size-3" />
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

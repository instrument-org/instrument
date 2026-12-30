import { ChatBox, ChatBoxLineWithActions } from "@/client/components/chat-box";
import { ProjectLead } from "@/client/components/toast-leads";
import { Button } from "@/client/components/ui/button";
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
import { ProjectMark } from "./project-mark";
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
  const listed = useQuery(
    rpcClient.workspace.projects.list.queryOptions(),
  ).data;
  const projects = listed ?? NO_PROJECTS;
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
  return {
    chat,
    declinedKey,
    dismiss,
    isAnswered:
      chat !== undefined && dismissals !== undefined && listed !== undefined,
    project,
  };
}

/**
 * A one-row box over a chat's box offering to file the chat under the project
 * whose well its group sits in (`offeredProject`): Add for a chat with no
 * project, Move for one filed elsewhere. It goes when the person answers,
 * presses ×, or sends, which leaves the chat where it is, folding away
 * (`BAR_MOTION`). An answer shows a toast whose Undo puts the chat back
 * where it was and turns the offer down, so it does not come straight back.
 */
export function ProjectOffer({ chatId }: { chatId: ChatId }) {
  const { chat, declinedKey, dismiss, isAnswered, project } =
    useProjectOffer(chatId);
  const setChatProject = useSetChatProject();
  const isReduced = useReducedMotion() === true;
  const decline = () => {
    if (project !== undefined) {
      dismiss(declinedKey, project.id);
    }
  };
  // A message sent while the offer is up answers it with no: the offer
  // keeps when the chat was last sent to as it came up. A new chat is shown
  // before its first message is in its record, so that message landing
  // answers nothing; until then the row's time is when the chat was made.
  const sentAt =
    chat === undefined || chat.messageCount === 0
      ? undefined
      : chat.lastUserMessageAt;
  const offered = project?.id;
  const shown = useRef<{ offered: string; sentAt: number | undefined }>(
    undefined,
  );
  useEffect(() => {
    if (offered === undefined) {
      shown.current = undefined;
      return;
    }
    if (
      shown.current?.offered !== offered ||
      shown.current.sentAt === undefined
    ) {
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
  // Mounted with its answer, so what was up before it is drawn as it stands
  // and only a later change moves.
  if (!isAnswered) {
    return null;
  }
  return (
    <AnimatePresence initial={false}>
      {project !== undefined && chat !== undefined && (
        <motion.div
          animate={{ height: "auto", opacity: 1 }}
          className="overflow-hidden"
          exit={{ height: 0, opacity: 0 }}
          initial={{ height: 0, opacity: 0 }}
          key={project.id}
          transition={isReduced ? { duration: 0 } : BAR_MOTION}
        >
          <div className="pb-2">
            <ChatBox
              aria-label={`${verb} to ${project.name}`}
              isWide
              role="group"
            >
              <ChatBoxLineWithActions
                actions={
                  <>
                    <Button onClick={accept} size="compact" variant="secondary">
                      {verb}
                    </Button>
                    <button
                      aria-label="Dismiss"
                      className="-mr-1.5 grid size-7 place-items-center rounded-lg text-muted-foreground hover:bg-foreground/6 hover:text-foreground"
                      onClick={decline}
                      type="button"
                    >
                      <XIcon className="size-3.5" />
                    </button>
                  </>
                }
                icon={<ProjectMark project={project} />}
                title={
                  <span className="block truncate">
                    {verb} this chat to {project.name}?
                  </span>
                }
              />
            </ChatBox>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

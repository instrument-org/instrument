import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import {
  chatChangesByChat,
  chatChangesHeading,
  type ChatId,
  type SessionMessageDataPart,
} from "@instrument-org/workspace/client";
import { BroomIcon } from "@phosphor-icons/react/Broom";
import { ClockIcon } from "@phosphor-icons/react/Clock";
import { useQuery } from "@tanstack/react-query";
import { isEqual } from "radashi";
import { type ReactNode, useContext, useState } from "react";

import {
  ChangeCard,
  ChangeRow,
  SHOWN_ROWS,
  useChangeCardUndo,
} from "./change-card";
import { type ChangesCard } from "./project-changes-card";
import {
  ScheduleChangeCard,
  scheduleSetBy,
  ScheduleSetLines,
} from "./schedule-change-card";
import { type Chat, type Project } from "./window/chats";
import { chatListOptions } from "./window/chat-list-query";
import { WindowContext } from "./window/context";
import { useScheduleComputers } from "./window/schedule-computers";
import { projectColor } from "./window/project-colors";
import { projectTint } from "./window/project-tint";
import { chatHref } from "@/shared/window/window-href";

type ChatChange = SessionMessageDataPart.ChatChange;

/**
 * What a turn did to the person's chats, as a card under the reply: a
 * heading drawn from the changes ("Archived 2 chats", "Organized 5 chats"),
 * then each chat it touched with a line per change, which opens that chat.
 * A turn that only set one schedule has a card of that (`ScheduleChangeCard`).
 * Undo puts back whatever still stands as the turn left it, and the card
 * then shows every change struck through.
 */
export function ChatChangesNote({
  card,
  changes,
  undone: undoneBefore = false,
}: {
  /** Where the card is, for its Undo to mark it undone on every device. */
  card?: ChangesCard;
  changes: ChatChange[];
  /** Undone already, by this device or another. */
  undone?: boolean;
}) {
  const appWindow = useContext(WindowContext);
  const { data: chats } = useQuery(chatListOptions());
  const { data: projects = [] } = useQuery(
    rpcClient.workspace.projects.list.queryOptions(),
  );
  const [expanded, setExpanded] = useState(false);
  const { undo, undone, undoing } = useChangeCardUndo({
    call: () =>
      rpcClient.workspace.chats.undoChanges.call({
        ...(card && { card }),
        changes,
      }),
    said: {
      kept: "Chats you changed later weren’t affected.",
      title: "Chat changes undone",
    },
    undoneBefore,
  });

  const rows = new Map(chats?.map((chat) => [chat.id, chat]));
  // A change the person has since changed themselves is theirs, and stays.
  const standing = changes.filter((change) => {
    const row = rows.get(change.chat);
    return row !== undefined && stillStands(change, row);
  });

  const computerOf = useScheduleComputers(
    changes.flatMap(
      (change) => scheduleOf(change, rows.get(change.chat)) ?? [],
    ),
  );
  const computerFor = (change: ChatChange) => {
    const schedule = scheduleOf(change, rows.get(change.chat));
    return schedule && computerOf(schedule)?.name;
  };
  const byChat = chatChangesByChat(changes);
  const shown = expanded ? byChat : byChat.slice(0, SHOWN_ROWS);
  const undoEnd = standing.length > 0 && {
    undo: {
      busy: undoing,
      onUndo: () => {
        void undo();
      },
    },
  };

  const [only] = changes;
  const set =
    changes.length === 1 && only !== undefined
      ? scheduleSetBy(only)
      : undefined;
  if (only && set) {
    const href = chatHref(only.chat);
    return (
      <ScheduleChangeCard
        computer={computerFor(only)}
        keptAs={instructionsKey(only.chat)}
        {...(appWindow && {
          opens: {
            href,
            open: () => {
              appWindow.openScreen(href);
            },
            title: titleOf(only.chat, changes, rows.get(only.chat)),
          },
        })}
        set={set}
        {...undoEnd}
        undone={undone}
      />
    );
  }

  return (
    <ChangeCard
      heading={chatChangesHeading(changes)}
      hidden={byChat.length - shown.length}
      icon={
        changes.every(
          (change) =>
            change.field === "schedule" ||
            (change.field === "created" && change.schedule !== undefined),
        )
          ? ClockIcon
          : BroomIcon
      }
      onShowMore={() => {
        setExpanded(true);
      }}
      slot="chat-changes"
      {...undoEnd}
      undone={undone}
    >
      {shown.map(({ changes: chatChanges, chat }) => (
        <ChatRow
          changes={chatChanges}
          computerOf={computerFor}
          key={chat}
          {...(appWindow && {
            href: chatHref(chat),
            onOpen: () => {
              appWindow.openScreen(chatHref(chat));
            },
          })}
          projects={projects}
          row={rows.get(chat)}
          title={titleOf(chat, chatChanges, rows.get(chat))}
          undone={undone}
        />
      ))}
    </ChangeCard>
  );
}

/** Whether a chat still has what the change set, as the list has it now. */
function stillStands(change: ChatChange, row: Chat) {
  switch (change.field) {
    case "title": {
      return row.title === change.after;
    }
    case "archived": {
      return row.archived === change.after;
    }
    case "starred": {
      return row.starred === change.after;
    }
    case "unread": {
      return row.unread === change.after;
    }
    case "project": {
      return (row.project ?? null) === change.after;
    }
    case "created": {
      return !row.archived;
    }
    case "schedule": {
      return isEqual(row.schedule ?? null, change.after);
    }
  }
}

/** The schedule a change set, as far as it says where it runs. */
function scheduleOf(change: ChatChange, row: Chat | undefined) {
  if (change.field === "schedule") {
    return change.after ?? undefined;
  }
  if (change.field !== "created") {
    return undefined;
  }
  if (change.wholeSchedule || !row?.schedule) {
    return change.wholeSchedule;
  }
  // Moved since, it was still made to run where the turn put it.
  return { ...row.schedule, runsOn: change.runsOn ?? row.schedule.runsOn };
}

/** A chat's title as the list has it, else the last one the turn gave it. */
function titleOf(chat: ChatId, changes: ChatChange[], row: Chat | undefined) {
  if (row?.title) {
    return row.title;
  }
  const renamed = changes.findLast((change) => change.field === "title");
  const made = changes.find((change) => change.field === "created");
  return renamed?.after ?? made?.title ?? chat;
}

/** One chat the turn touched: its title, then a line for each change. */
function ChatRow({
  changes,
  computerOf,
  href,
  onOpen,
  projects,
  row,
  title,
  undone,
}: {
  changes: ChatChange[];
  /** The computer a schedule it set runs on, where the person has several. */
  computerOf: (change: ChatChange) => string | undefined;
  /** The chat's address, which its title links to, with `onOpen`. */
  href?: string;
  onOpen?: () => void;
  projects: readonly Project[];
  row: Chat | undefined;
  title: string;
  undone: boolean;
}) {
  // An archived chat reads as put away, as it does in the list.
  const away = !undone && row?.archived === true;
  const scheduled = undone ? undefined : changes.find(scheduleSetBy);
  const set = scheduled && scheduleSetBy(scheduled);
  return (
    <ChangeRow
      lines={changes.map((change) => ({
        key: change.field,
        words: changeWords(change, projects, undone, computerOf(change)),
      }))}
      name={undone ? <span className="line-through">{title}</span> : title}
      {...(href !== undefined &&
        onOpen && { opens: { href, open: onOpen, title } })}
      quiet={away || undone}
      struck={undone}
    >
      {scheduled && set && (
        <ScheduleSetLines keptAs={instructionsKey(scheduled.chat)} set={set} />
      )}
    </ChangeRow>
  );
}

/** What a card's instructions of a chat's schedule are kept open under. */
const instructionsKey = (chat: ChatId) => `schedule-instructions:${chat}`;

/** What one change did to a chat: "Moved to Travel", "Renamed from “Trip”". */
function changeWords(
  change: ChatChange,
  projects: readonly Project[],
  undone: boolean,
  computer: string | undefined,
): ReactNode {
  const on = computer === undefined ? "" : ` on ${computer}`;
  switch (change.field) {
    case "title": {
      return `Renamed from “${change.before}”`;
    }
    case "archived": {
      return change.after ? "Archived" : "Unarchived";
    }
    case "starred": {
      return change.after ? "Starred" : "Unstarred";
    }
    case "unread": {
      return change.after ? "Marked as unread" : "Marked as read";
    }
    case "project": {
      return change.after === null ? (
        <>
          Removed from{" "}
          <ProjectName id={change.before} projects={projects} undone={undone} />
        </>
      ) : (
        <>
          Moved to{" "}
          <ProjectName id={change.after} projects={projects} undone={undone} />
        </>
      );
    }
    case "created": {
      return change.schedule === undefined
        ? "Started"
        : `Scheduled “${change.schedule}”${on}`;
    }
    case "schedule": {
      if (change.after === null) {
        return "Stopped scheduling";
      }
      if (change.before?.paused !== change.after.paused && change.before) {
        return change.after.paused
          ? "Paused its schedule"
          : "Resumed its schedule";
      }
      if (
        change.before &&
        isEqual({ ...change.before, runsOn: change.after.runsOn }, change.after)
      ) {
        return `Moved its schedule to ${computer ?? "another computer"}`;
      }
      return `${change.before === null ? "Scheduled" : "Changed schedule to"} “${change.after.name}”${on}`;
    }
  }
}

/** A project's name in its own ink, or "a project" for one that is gone. */
function ProjectName({
  id,
  projects,
  undone,
}: {
  id: null | string;
  projects: readonly Project[];
  undone: boolean;
}) {
  const project = projects.find((each) => each.id === id);
  if (!project) {
    return "a project";
  }
  return (
    <span
      className={cn(
        "font-medium",
        !undone && "text-(--project-tint-ink) project-tint",
      )}
      style={undone ? undefined : projectTint(projectColor(project))}
    >
      {project.name}
    </span>
  );
}

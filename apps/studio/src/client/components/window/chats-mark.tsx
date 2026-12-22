import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/client/components/ui/popover";
import { rpcClient } from "@/client/rpc/client";
import { type ChatId } from "@instrument-org/workspace/client";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { ChatsCircleIcon } from "@phosphor-icons/react/ChatsCircle";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { useAppsBySlug } from "./apps-by-slug";
import { useCloseArchivedChat } from "./archived-chat-tabs";
import { type OpenAddress } from "./bookmark-menu";
import { useChatActionsFor } from "./chat-actions";
import { type RowDensity } from "./chat-list-view";
import { chatListOptions } from "./chat-list-query";
import { ChatMarkIcon, chatStateIcon, isAtWork } from "./chat-mark";
import { ChatRow } from "./chat-row";
import { showChatsInPanel } from "./chats-ask";
import { byLastUserMessage, type Chat } from "./chats";
import { useShowChatGroup } from "./chat-group";
import { useDeleteChat } from "./delete-chat";
import { pressShortcut } from "./drag/press-bookmark";
import { ScreenMark } from "./screen-mark";
import { useShell } from "./shell-context";
import { useMinuteClock } from "./use-minute-clock";
import { useSetChatProject } from "./use-set-chat-project";
import { CHATS_INDEX_HREF, chatHref } from "@/shared/window/window-href";

/** How many chats the menu lists, newest first. */
const RECENT_CHATS_SHOWN = 12;

/**
 * Chats at the bookmarks bar's start, ahead of Files: a press shows every
 * chat in the side panel, and the caret beside
 * it lists the chats talked to last, newest first, each in the chat list's
 * one-line row. A pick brings up the open tab group that chat is in
 * (`useShowChatGroup`), and a chat in none opens in this tab.
 * Chats and each row drag as a bookmark to where they go
 * (`pressShortcut`), the menu getting out of the way.
 */
export function ChatsMark({ open }: { open: OpenAddress }) {
  const [isOpen, setOpen] = useState(false);
  const deleteChat = useDeleteChat();
  const { data } = useQuery(chatListOptions());
  const showChatGroup = useShowChatGroup();
  const recent = byLastUserMessage(
    (data ?? []).filter((chat) => !chat.archived),
  ).slice(0, RECENT_CHATS_SHOWN);
  return (
    <div className="flex h-6 shrink-0 items-center rounded-md text-xs text-foreground/80 has-data-[state=open]:bg-foreground/8 has-[button:hover]:bg-foreground/5">
      <button
        className="flex h-6 cursor-default items-center gap-1.5 rounded-l-md pr-1 pl-1.5 hover:bg-foreground/8 hover:text-foreground"
        onClick={() => {
          showChatsInPanel();
        }}
        onPointerDown={(event) => {
          pressShortcut(event, { href: CHATS_INDEX_HREF, title: "Chats" });
        }}
        type="button"
      >
        <ChatsCircleIcon className="size-3.5 shrink-0 text-foreground/70" />
        <span className="@max-[24rem]/bookmarks:sr-only">Chats</span>
      </button>
      <Popover onOpenChange={setOpen} open={isOpen}>
        <PopoverTrigger
          aria-label="Open a recent chat"
          className="grid h-6 w-4.5 cursor-default place-items-center rounded-r-md text-foreground/60 hover:bg-foreground/8 hover:text-foreground data-[state=open]:text-foreground"
        >
          <CaretDownIcon className="size-2.5" weight="bold" />
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="flex w-80 flex-col overflow-y-auto scroll-fade-y p-1"
          maxHeight="480px"
        >
          {recent.length === 0 ? (
            <p className="px-2.5 py-2 text-[13px] text-muted-foreground">
              Chats you start show up here.
            </p>
          ) : (
            recent.map((chat) => (
              <RecentChatRow
                chat={chat}
                key={chat.id}
                onDelete={() => {
                  deleteChat(chat);
                }}
                onOpen={() => {
                  setOpen(false);
                  if (!showChatGroup(chat.id)) {
                    open(chatHref(chat.id));
                  }
                }}
                onPress={(event) => {
                  pressShortcut(
                    event,
                    { href: chatHref(chat.id), title: chat.title },
                    () => {
                      setOpen(false);
                    },
                  );
                }}
              />
            ))
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}

/** One chat of the menu: the chat list's row at one line, with no controls, led by the chat's mark. */
export function RecentChatRow({
  chat,
  density = "one",
  isProjectShown = true,
  onDelete,
  onOpen,
  onPress,
  shortTime,
}: {
  chat: Chat;
  /** How much of the chat the row shows: see `RowDensity`. */
  density?: RowDensity;
  /** Whether the row names the project the chat is filed under: not on that project's page. */
  isProjectShown?: boolean;
  onDelete: () => void;
  onOpen: () => void;
  onPress: (event: React.PointerEvent<HTMLElement>) => void;
  /** The row's time where its container is narrow (`ChatRow`). */
  shortTime?: (date: Date, now: Date) => string;
}) {
  const shell = useShell();
  const appsBySlug = useAppsBySlug();
  const actionsFor = useChatActionsFor();
  const closeArchivedChat = useCloseArchivedChat();
  const setChatProject = useSetChatProject();
  const now = useMinuteClock();
  const projects =
    useQuery(rpcClient.workspace.projects.list.queryOptions()).data ?? [];
  return (
    <ChatRow
      actions={actionsFor(chat).map((action) =>
        action.id === "archive"
          ? {
              ...action,
              run: () => {
                action.run();
                closeArchivedChat(chat);
              },
            }
          : action,
      )}
      appsBySlug={appsBySlug}
      chat={chat}
      density={density}
      isOpen={false}
      isPlain
      isProjectShown={isProjectShown}
      mark={
        <ChatMarkIcon
          isUnread={chat.unread}
          isWorking={isAtWork(chat)}
          icon={
            <span className="grid h-3.5 w-4 shrink-0 place-items-center [&_svg]:size-3.5">
              {chatStateIcon(chat) ?? (
                <ScreenMark
                  appsBySlug={appsBySlug}
                  chatId={undefined}
                  chatTitles={NO_TITLES}
                  href={chatHref(chat.id)}
                />
              )}
            </span>
          }
        />
      }
      now={now}
      onDelete={onDelete}
      onNewProject={(name) => {
        shell.onNewProject(chat.id, name);
      }}
      onOpen={onOpen}
      onPress={onPress}
      onSetProject={(next) => {
        setChatProject(chat.id, next);
      }}
      projects={projects}
      {...(shortTime && { shortTime })}
    />
  );
}

/** The menu's marks name no chat: a chat's mark is the same whatever its title. */
const NO_TITLES = new Map<ChatId, string>();

import { aboutChat, aboutFile } from "@/client/components/toast-leads";
import { revealInFileManager } from "@/client/lib/show-in-files";
import { osConventions } from "@/client/lib/utils";
import { UNDO_LABEL } from "@/client/lib/undo-toast";
import { openReportDialog } from "@/client/atoms/report-dialog";
import { feedbackReport } from "@/client/lib/problem-reports";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { type ChatId } from "@instrument-org/workspace/client";
import { safe } from "@orpc/client";
import { ArchiveIcon } from "@phosphor-icons/react/Archive";
import { ArrowCounterClockwiseIcon } from "@phosphor-icons/react/ArrowCounterClockwise";
import { CardsThreeIcon } from "@phosphor-icons/react/CardsThree";
import { ClockIcon } from "@phosphor-icons/react/Clock";
import { ChatTeardropTextIcon } from "@phosphor-icons/react/ChatTeardropText";
import { FileArrowDownIcon } from "@phosphor-icons/react/FileArrowDown";
import { NotificationIcon } from "@phosphor-icons/react/Notification";
import { PencilSimpleIcon } from "@phosphor-icons/react/PencilSimple";
import { StarIcon } from "@phosphor-icons/react/Star";
import { TrashIcon } from "@phosphor-icons/react/Trash";
import {
  type QueryClient,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { toast } from "@/client/lib/toast";
import {
  newBookmarkPlace,
  removeChatBookmarkOps,
} from "@/client/bookmarks/edit";
import {
  applyBookmarkOpsAtom,
  bookmarkedChatsAtom,
  bookmarksStateAtom,
  lastBookmarkFolderAtom,
} from "@/client/bookmarks/store";
import { type Bookmarks } from "@/shared/bookmarks";
import { chatAddressOf, instrumentLinkOf } from "@instrument-org/shared";
import { answerCommands } from "@/client/lib/keyboard-place";
import { useAtomValue, useStore } from "jotai";
import { useEffect, useEffectEvent, useState } from "react";

import { BookmarkEditor } from "./bookmark-editor";
import { type ChatRowPainting, paintChatRow } from "./chat-list-query";
import { type Chat } from "./chats";
import { type RowAction } from "./row-shell";

/** Which chat a call is about, as every chat mutation takes it. */
interface ChatInput {
  id: ChatId;
}

/** A chat as its toasts take it: named, where the caller has its title. */
interface NamedChat extends ChatInput {
  title?: string;
}

/**
 * A chat's actions as every menu of one lists them, each group set off by a
 * separator: its marks first, then saving it as a file, which every menu
 * follows with `ChatCopyMenu`, then sending feedback about it, then putting
 * it away. A menu adds its own entries between these, never reorders them.
 */
export function chatMenuGroups(actions: RowAction[]) {
  const of = (ids: string[]) =>
    actions.filter((action) => ids.includes(action.id));
  return {
    feedback: of(["feedback"]),
    files: of(["export"]),
    marks: of(["read", "unread", "bookmark", "remove-bookmark"]),
    put: of(["archive", "unarchive"]),
  };
}

/**
 * What a chat's menus offer that only the place showing the chat can do,
 * since each happens there: renaming it in its title's field, filing it
 * from the project picker (left out where the menu files it from a submenu
 * of its own), and asking before it is deleted, then Schedule… where
 * scheduled chats are on (`useScheduleInBox`). Every menu of a chat lists
 * them from here, beside `useChatActionsFor`'s.
 */
export function chatHeadActions({
  isFiled = false,
  onDelete,
  onProject,
  onRename,
  schedule,
}: {
  /** Whether the chat is filed under a project in use, which names the filing Change Project rather than Add to Project. */
  isFiled?: boolean;
  onDelete: () => void;
  onProject?: () => void;
  onRename: () => void;
  schedule?: { label: string; run: () => void } | undefined;
}): RowAction[] {
  return [
    {
      icon: <PencilSimpleIcon className="size-3.5" />,
      id: "rename",
      label: "Rename",
      menuOnly: true,
      run: onRename,
    },
    ...(onProject
      ? [
          {
            icon: <CardsThreeIcon className="size-3.5" />,
            id: "project",
            label: isFiled ? "Change Project…" : "Add to Project…",
            menuOnly: true,
            run: onProject,
          },
        ]
      : []),
    {
      icon: <TrashIcon className="size-3.5" />,
      id: "delete",
      label: "Delete Chat",
      menuOnly: true,
      run: onDelete,
    },
    ...(schedule
      ? [
          {
            icon: <ClockIcon className="size-3.5" />,
            id: "schedule",
            label: schedule.label,
            menuOnly: true,
            run: schedule.run,
          },
        ]
      : []),
  ];
}

/** The actions of one chat, where one chat is all there is: the head of its pane. */
export function useChatActions(chat: Chat): RowAction[] {
  return useChatActionsFor()(chat);
}

/**
 * What a chat offers that no line of it carries, in the order the row's
 * edge and its menu list them: putting it away, or back in the inbox, with
 * an undo in the toast either way; marking it read while it carries the
 * unread mark, or unread while it does not, whatever it holds, with no
 * toast at all, since the row itself says which it is; bookmarking it or
 * removing its bookmark, last, where a bookmarked row wears its star; and, in
 * the menu alone, exporting it as Markdown and sending feedback about it.
 *
 * Answered for any chat by one set of mutations, so a list asks once and
 * hands each row its actions, rather than every row registering its own ten
 * observers on the mutation cache and re-rendering on every other row's
 * archive. Everything that depends on the chat happens in the call.
 */
export function useChatActionsFor(): (chat: Chat) => RowAction[] {
  const queryClient = useQueryClient();
  // The rest are each held as their stable `mutate` rather than as the
  // mutation object, which is new on every render and would make the
  // function returned below new with it, and every row the list memoizes on
  // it render again.
  const { mutate: read } = useMutation(
    rpcClient.workspace.chats.read.mutationOptions<ChatRowPainting>({
      onError: (_error, _input, painting) => {
        painting?.failed();
      },
      onMutate: (input) =>
        paintChatRow(queryClient, input.id, {
          unread: false,
          unreadByUser: false,
        }),
      onSuccess: (at, _input, painting) => {
        painting.landed(at);
      },
    }),
  );
  const { mutate: unread } = useMutation(
    rpcClient.workspace.chats.unread.mutationOptions<ChatRowPainting>({
      onError: (_error, _input, painting) => {
        painting?.failed();
      },
      onMutate: (input) =>
        paintChatRow(queryClient, input.id, {
          unread: true,
          unreadByUser: true,
        }),
      onSuccess: (at, _input, painting) => {
        painting.landed(at);
      },
    }),
  );
  const store = useStore();
  const bookmarked = useAtomValue(bookmarkedChatsAtom);
  return (chat) => {
    const input = { id: chat.id };
    const put: RowAction = chat.archived
      ? {
          icon: <ArrowCounterClockwiseIcon className="size-3.5" />,
          id: "unarchive",
          label: "Unarchive",
          run: () => {
            setArchived(queryClient, chat, false);
          },
        }
      : {
          icon: <ArchiveIcon className="size-3.5" />,
          id: "archive",
          label: "Archive",
          run: () => {
            setArchived(queryClient, chat, true);
          },
        };
    const mark: RowAction = chat.unread
      ? {
          // The unread view's mark, lit while the chat is unread, the way
          // the star is lit while it is starred.
          icon: <NotificationIcon className="size-3.5" weight="fill" />,
          id: "read",
          label: "Mark as Read",
          run: () => {
            read(input);
          },
        }
      : {
          icon: <NotificationIcon className="size-3.5" />,
          id: "unread",
          label: "Mark as Unread",
          run: () => {
            unread(input);
          },
        };
    const bookmark: RowAction = bookmarked.has(chat.id)
      ? {
          // In the star's amber, as the bookmarked row's own star is.
          icon: (
            <StarIcon className="size-3.5 text-warning-500" weight="fill" />
          ),
          id: "remove-bookmark",
          label: "Remove from Bookmarks",
          run: () => {
            removeChatBookmark(store, chat.id);
          },
        }
      : {
          icon: <StarIcon className="size-3.5" />,
          id: "bookmark",
          label: "Add to Bookmarks",
          run: () => {
            addChatBookmark(store, chat);
          },
        };
    const exported: RowAction = {
      icon: <FileArrowDownIcon className="size-3.5" />,
      id: "export",
      label: "Export as Markdown…",
      menuOnly: true,
      run: () => {
        void exportChat(chat);
      },
    };
    const feedback: RowAction = {
      icon: <ChatTeardropTextIcon className="size-3.5" />,
      id: "feedback",
      label: "Send Feedback…",
      menuOnly: true,
      run: () => {
        openReportDialog(
          feedbackReport({
            chatId: chat.id,
            surface: "chat-menu",
            tag: undefined,
          }),
        );
      },
    };
    return [put, mark, bookmark, exported, feedback];
  };
}

/**
 * Saves the chat as a Markdown file wherever the person picks, offered
 * under its title in Downloads. Closing the save dialog says nothing.
 */
async function exportChat({ id, title }: Pick<Chat, "id" | "title">) {
  const [error, saved] = await safe(
    rpcClient.workspace.chats.markdown
      .call({ id })
      .then(({ fileName, markdown }) =>
        rpcClient.utils.saveTextFile.call({ fileName, text: markdown }),
      ),
  );
  if (error) {
    toast.error("Couldn’t export the chat", { cause: error, line: title });
    return;
  }
  if (saved.status === "saved") {
    const { path } = saved;
    toast("Exported the chat", {
      ...aboutFile({ path }),
      action: {
        label: osConventions().showInFileManager,
        onClick: () => {
          void revealInFileManager(path);
        },
      },
    });
  }
}

type Store = ReturnType<typeof useStore>;

/** Bookmarks a chat where the address bar's star keeps a bookmark made now. */
function addChatBookmark(store: Store, chat: Pick<Chat, "id" | "title">) {
  const state = store.get(bookmarksStateAtom);
  void store.set(applyBookmarkOpsAtom, [
    {
      bookmark: {
        id: crypto.randomUUID(),
        ...newBookmarkPlace(state, store.get(lastBookmarkFolderAtom)),
        title: chat.title,
        url: chatAddressOf(chat.id),
      },
      type: "add",
    },
  ]);
}

function removeChatBookmark(store: Store, chat: ChatId) {
  void store.set(
    applyBookmarkOpsAtom,
    removeChatBookmarkOps(store.get(bookmarksStateAtom), chat),
  );
}

/**
 * The window's Bookmark This Tab (⌘D) on a chat up on the side with the
 * keyboard, answered by the chat's head: bookmarks the chat, with an undo
 * in the toast, as its menu’s Add to Bookmarks does. On a chat already bookmarked it
 * opens the bookmark's editor, as a browser's ⌘D does; the head renders what
 * this returns.
 */
export function useChatBookmarkChord(
  chat: Pick<Chat, "id" | "title"> | undefined,
  element: () => Element | null,
) {
  const store = useStore();
  const [editing, setEditing] = useState<string>();
  const state = useAtomValue(bookmarksStateAtom);
  const press = useEffectEvent(() => {
    if (!chat) {
      return;
    }
    const kept = chatBookmarkOf(store.get(bookmarksStateAtom), chat.id);
    if (kept) {
      setEditing(kept.id);
      return;
    }
    addChatBookmark(store, chat);
    toast("Bookmark added", {
      ...aboutChat(chat.title),
      action: {
        label: UNDO_LABEL,
        onClick: () => {
          removeChatBookmark(store, chat.id);
        },
      },
    });
  });
  const getElement = useEffectEvent(element);
  const hasChat = chat !== undefined;
  useEffect(() => {
    if (!hasChat) {
      return;
    }
    return answerCommands({
      answers: {
        bookmarkTab: () => {
          press();
        },
      },
      element: () => getElement(),
      wholeSide: true,
    });
  }, [hasChat]);
  const bookmark = state.bookmarks.find(({ id }) => id === editing);
  return (
    bookmark && (
      <BookmarkEditor
        bookmark={bookmark}
        onClose={() => {
          setEditing(undefined);
        }}
      />
    )
  );
}

/** The first bookmark of a chat's address, if it is kept. */
function chatBookmarkOf(state: Bookmarks, chat: ChatId) {
  return state.bookmarks.find((bookmark) => {
    const link = instrumentLinkOf(bookmark.url);
    return link?.kind === "chat" && link.name === chat;
  });
}

/**
 * Puts a chat away or brings it back. Each way's toast offers the other
 * way back, so an undo can be undone, by its button alone: ⌘Z pressed twice
 * would take the undo back; the toast hangs off the call's answer
 * rather than off a row, since the row is gone from the list by the time it
 * lands. Outside the hook so that it is one function for the window's life,
 * which the actions handed to every row are memoized on.
 */
export function setArchived(
  queryClient: QueryClient,
  chat: NamedChat,
  archived: boolean,
  { isUndo = false } = {},
) {
  const input = { id: chat.id };
  // A quick Undo paints over the paint it undoes, so the row never shows
  // the first request's answer in between.
  const painting = paintChatRow(queryClient, input.id, { archived });
  const call = archived
    ? rpcClient.workspace.chats.archive.call(input)
    : rpcClient.workspace.chats.unarchive.call(input);
  call.then(
    (at) => {
      painting.landed(at);
      toast(archived ? "Archived" : "Unarchived", {
        ...(chat.title !== undefined && aboutChat(chat.title)),
        action: {
          label: isUndo ? "Undo" : UNDO_LABEL,
          onClick: () => {
            setArchived(queryClient, chat, !archived, { isUndo: !isUndo });
          },
        },
      });
    },
    (error: unknown) => {
      painting.failed();
      toast.error(
        archived
          ? "Couldn’t archive the chat"
          : "Couldn’t move the chat to the inbox",
        { cause: error, line: chat.title },
      );
    },
  );
}

/**
 * The chats this window put in the trash, by id: one gone for any other
 * reason (deleted on another computer, in another window) is what its tab
 * says went.
 */
export const trashedHere = new Set<ChatId>();

/**
 * Puts a chat in the trash with every task it started, as Delete does: the
 * row leaves the list at once and stays out until the list has it gone, and
 * the chat's session is no longer read. Answers what puts it back
 * (`chats.putBack`), or null when it can't come back. Throws where the
 * trash refused it, the row back in the list.
 */
export async function trashChat(queryClient: QueryClient, id: ChatId) {
  trashedHere.add(id);
  const painting = paintChatRow(queryClient, id, "gone");
  let trashed: RPCOutput["workspace"]["chats"]["trash"];
  try {
    trashed = await rpcClient.workspace.chats.trash.call({ id });
  } catch (error) {
    painting.failed();
    throw error;
  }
  painting.landed(trashed.at);
  queryClient.removeQueries({
    queryKey: rpcClient.workspace.chats.session.queryKey({ input: { id } }),
  });
  return { putBack: trashed.putBack };
}

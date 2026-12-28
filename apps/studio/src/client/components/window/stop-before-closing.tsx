import { visitIdOf } from "@/shared/window/tab-history";
import { type CloseChord } from "@/client/atoms/tab-navigation-block";
import { type WindowTab } from "@/shared/window/window-tab";
import { GlyphLead, moreWords } from "@/client/components/toast-leads";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogBody,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/client/components/ui/alert-dialog";
import { toast } from "@/client/lib/toast";
import { WINDOW_SHORTCUTS } from "@/shared/window-shortcuts";
import { rpcClient } from "@/client/rpc/client";
import {
  browserTargetOf,
  UNTITLED_CHAT_TITLE,
} from "@instrument-org/workspace/client";
import { ChatCircleIcon } from "@phosphor-icons/react/ChatCircle";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useStore } from "jotai";
import { unique } from "radashi";
import { useRef, useState } from "react";

import { ChatGlyph } from "./chat-glyph";
import { chatListOptions } from "./chat-list-query";
import { ChatMarkIcon, chatStateIcon, isAtWork } from "./chat-mark";
import { type Chat } from "./chats";
import {
  chatsStoppedByClose,
  chatsStoppedByPages,
  type StoppedByPage,
  type ClosingWhat,
  stopQuestionCopy,
} from "./close-stops";
import { windowTabsAtom } from "./window-tabs";

/** The tabs agents are on now, by the chat. */
const inUseOptions = () =>
  rpcClient.workspace.browser.live.inUse.experimental_liveOptions();

/** A close waiting on the question: what it stops, and what each answer does. */
interface Asking {
  chats: Chat[];
  /** Those among them stopped by the close of the page their agent is on, rather than of a tab of their own. */
  byPage: StoppedByPage[];
  /** Each close asked for while the question was up, run in order on Stop and Close; each is handed the stops, settled. */
  closes: ((stopped: Promise<unknown>) => void)[];
  cancels: (() => void)[];
  /** The close chord the close came from, which Stop and Close shows and answers to; Return alone after a click. */
  chord?: CloseChord;
  what: ClosingWhat;
}

/**
 * Asks before a close that stops a chat, by a tab of its own
 * (`chatsStoppedByClose`) or the page its agent is on
 * (`chatsStoppedByPages`), and on
 * Stop and Close stops each chat as the composer's Stop does, then closes.
 * A close that stops nothing goes ahead at once. Closes asked for while the
 * question is up (Close Other Tabs closing tab by tab) join it, so one
 * question covers them all. A close from a chord (`chord`) shows that chord
 * on Stop and Close, and pressing it again answers.
 */
export function useStopBeforeClosing() {
  const queryClient = useQueryClient();
  const store = useStore();
  // Kept read while the window is up, so a close finds it as it stands.
  useQuery(inUseOptions());
  const asking = useRef<Asking>(undefined);
  // What the dialog shows, kept through its exit once answered.
  const [shown, setShown] = useState<Asking>();
  const [isOpen, setOpen] = useState(false);

  // Pages asked whether to leave, one close at a time, as each comes up in turn.
  const leaving = useRef<Promise<unknown>>(Promise.resolve());

  /**
   * Asks each page among the closing tabs that holds its close up "Leave
   * site?" first, as Chromium does (`askBeforeClosingPages`); Cancel there
   * keeps everything open. Then asks about the chats the close stops.
   */
  const ask = (
    tabs: readonly WindowTab[],
    what: ClosingWhat,
    close: (stopped: Promise<unknown>) => void,
    cancel?: () => void,
    chord?: CloseChord,
  ) => {
    const pages = tabs
      .filter((tab) => tab.kind === "page")
      .map((tab) => browserTargetOf(visitIdOf(tab)));
    if (pages.length === 0) {
      askToStop(tabs, what, close, cancel, chord);
      return;
    }
    // A close of a page already asking whether to leave for a close is its
    // Leave Page, as Cmd+W pressed again is: the close that asked goes ahead,
    // and this one asks only the other pages. Queued behind that close, it
    // would wait on its own answer.
    const askingToLeave = (
      queryClient.getQueryData(
        rpcClient.browser.live.pageDialogs.experimental_liveOptions().queryKey,
      ) ?? []
    ).filter(
      (dialog) =>
        dialog.closing !== undefined && pages.includes(dialog.targetId),
    );
    for (const dialog of askingToLeave) {
      void rpcClient.browser.answerPageDialog
        .call({ answer: { accept: true }, id: dialog.id })
        .catch(() => {
          // A question no longer waiting was answered or its page went, and
          // either way the page is leaving.
        });
    }
    const asked = pages.filter(
      (page) => !askingToLeave.some((dialog) => dialog.targetId === page),
    );
    leaving.current = leaving.current.then(() =>
      (asked.length === 0
        ? Promise.resolve(true)
        : rpcClient.browser.askBeforeClosingPages.call({ targetIds: asked })
      )
        .catch(() => true)
        .then((isLeaving) => {
          if (isLeaving) {
            askToStop(tabs, what, close, cancel, chord);
          } else {
            cancel?.();
          }
        }),
    );
  };

  const askToStop = (
    tabs: readonly WindowTab[],
    what: ClosingWhat,
    close: (stopped: Promise<unknown>) => void,
    cancel?: () => void,
    chord?: CloseChord,
  ) => {
    const listed = queryClient.getQueryData(chatListOptions().queryKey);
    const own = chatsStoppedByClose(tabs, listed);
    const byPage = chatsStoppedByPages(
      tabs,
      listed,
      queryClient.getQueryData(inUseOptions().queryKey),
      store.get(windowTabsAtom).tabs,
    ).filter(({ chat }) => !own.some((each) => each.id === chat.id));
    const chats = [...own, ...byPage.map(({ chat }) => chat)];
    if (chats.length === 0) {
      close(Promise.resolve());
      return;
    }
    const before = asking.current;
    const next: Asking = before
      ? {
          // A chat whose own tab is closing too is stopped by that.
          byPage: unique(
            [...before.byPage, ...byPage],
            ({ chat }) => chat.id,
          ).filter(
            ({ chat }) =>
              before.byPage.some((each) => each.chat.id === chat.id) ||
              !before.chats.some((each) => each.id === chat.id),
          ),
          cancels: cancel ? [...before.cancels, cancel] : before.cancels,
          chats: unique([...before.chats, ...chats], (chat) => chat.id),
          closes: [...before.closes, close],
          ...(before.chord && { chord: before.chord }),
          what: before.what,
        }
      : {
          byPage,
          cancels: cancel ? [cancel] : [],
          chats,
          closes: [close],
          ...(chord && { chord }),
          what,
        };
    asking.current = next;
    setShown(next);
    setOpen(true);
  };

  const settle = (isStopping: boolean) => {
    const answered = asking.current;
    asking.current = undefined;
    setOpen(false);
    if (!answered) {
      return;
    }
    if (!isStopping) {
      for (const cancel of answered.cancels) {
        cancel();
      }
      return;
    }
    const stopped = Promise.allSettled(
      answered.chats.map((chat) => {
        const closed = answered.byPage.find((each) => each.chat.id === chat.id);
        const stopping = closed
          ? rpcClient.workspace.session.stopOnClose.call({
              id: chat.id,
              page: closed.page,
              tab: closed.tab,
            })
          : rpcClient.workspace.session.stop.call({ id: chat.id });
        return stopping.catch((error: unknown) => {
          toast.error("Couldn’t stop the chat", {
            cause: error,
            line: chat.title,
          });
        });
      }),
    );
    for (const close of answered.closes) {
      close(stopped);
    }
  };

  const copy =
    shown &&
    stopQuestionCopy({
      chats: shown.chats,
      closes: shown.closes.length,
      isUsingPage: shown.byPage.length > 0,
      what: shown.what,
    });
  const dialog = (
    <AlertDialog
      onOpenChange={(open) => {
        if (!open) {
          settle(false);
        }
      }}
      open={isOpen}
    >
      {/* The chord that asked, pressed again, stops and closes, as Cmd+W
          closes a pinned tab group the second time. */}
      <AlertDialogContent
        {...(shown?.chord && {
          answer: {
            chord: shown.chord,
            run: () => {
              settle(true);
            },
          },
        })}
      >
        <AlertDialogHeader
          {...(shown?.chats.length === 1 && {
            lead: <GlyphLead icon={ChatCircleIcon} />,
          })}
        >
          <AlertDialogTitle>{copy?.title}</AlertDialogTitle>
          <AlertDialogDescription>{copy?.description}</AlertDialogDescription>
        </AlertDialogHeader>
        {shown && shown.chats.length > 1 && <ChatList chats={shown.chats} />}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              settle(true);
            }}
            {...(shown?.chord && {
              keys: WINDOW_SHORTCUTS[shown.chord].accelerator,
            })}
            variant="destructive"
          >
            Stop and Close
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  /**
   * Whether the window may close, asked when the person closes it: true at
   * once when no chat in it works, else once Stop and Close has stopped them.
   */
  const askForWindow = (tabs: readonly WindowTab[]) =>
    new Promise<boolean>((resolve) => {
      ask(
        tabs,
        "window",
        (stopped) => {
          void stopped.then(() => {
            resolve(true);
          });
        },
        () => {
          resolve(false);
        },
      );
    });

  return { ask, askForWindow, dialog };
}

/** How many chats the question lists before it counts the rest. */
const MOST_LISTED = 5;

/** The chats a close stops, each led by the mark it has in its tab, which is its spinner while it works. */
function ChatList({ chats }: { chats: readonly Chat[] }) {
  const more = chats.length - MOST_LISTED;
  return (
    <AlertDialogBody>
      <ul className="overflow-hidden rounded-xl border py-1 text-sm">
        {chats.slice(0, MOST_LISTED).map((chat) => (
          <li className="flex h-9 items-center gap-2.5 px-3" key={chat.id}>
            <span className="flex shrink-0 text-muted-foreground">
              <ChatMarkIcon
                isUnread={chat.unread}
                isWorking={isAtWork(chat)}
                icon={
                  chatStateIcon(chat, "size-4") ?? (
                    <ChatGlyph chat={chat.id} className="size-4" />
                  )
                }
              />
            </span>
            <span className="min-w-0 truncate">
              {chat.title.trim() || UNTITLED_CHAT_TITLE}
            </span>
          </li>
        ))}
        {more > 0 && (
          <li className="flex h-9 items-center pr-3 pl-9.5 text-muted-foreground">
            {moreWords(more)}
          </li>
        )}
      </ul>
    </AlertDialogBody>
  );
}

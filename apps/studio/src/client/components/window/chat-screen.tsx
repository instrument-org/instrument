import { aboutChat } from "@/client/components/toast-leads";
import { DeveloperCause } from "@/client/components/developer-cause";
import { FileOpenContext } from "@/client/components/file-open-context";
import { PageOpenContext } from "@/client/components/page-open-context";
import { ChatConversation } from "@/client/components/task/chat";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@/client/components/ui/alert";
import { Button } from "@/client/components/ui/button";
import { Spinner } from "@/client/components/ui/spinner";
import { ChatAbsence } from "@/client/components/window/not-found";
import { useDefaultModelURI } from "@/client/hooks/use-default-model-uri";
import { ChatSessionProvider } from "@/client/hooks/use-chat-session";
import { useChatOpenStep } from "@/client/lib/slow-chat-opens";
import { createMessageOptions } from "@/client/lib/message-sends";
import { rpcClient } from "@/client/rpc/client";
import { WorkspaceStoppedError } from "@/client/rpc/host-link";
import { APP_NAME } from "@instrument-org/shared";
import {
  type ChatId,
  type LayoutRead,
  type SessionMessageDataPart,
  type StoreId,
} from "@instrument-org/workspace/client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "@/client/lib/toast";
import { stripMarkdown } from "@instrument-org/shared/strip-markdown";
import {
  type ReactNode,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
} from "react";

import { AskPills } from "./ask-pills";
import { useGroupTab } from "./group-tab";
import { trashedHere } from "./chat-actions";
import { chatListOptions } from "./chat-list-query";
import { useWindow, WindowContext } from "./context";
import { askedFromChat, type OpenAsk } from "./open-ask";
import { asksPart } from "@/shared/window/asks-part";
import { useComposerAsks, useStagedAskActions } from "./staged-asks";
import { useChatOnScreen } from "./use-chat-on-screen";
import { useChatSyncWait } from "./use-chat-sync-wait";
import { useReadOnView } from "./use-read-on-view";
import { useStaysMissing } from "./use-stays-missing";

/**
 * How long a chat with no session is waited for before it is called gone: a
 * chat is only believed missing once it has stayed missing, re-asked each
 * interval, with nothing on its way to make it.
 */
const MISSING_RECHECK_MS = 1000;

interface ChatScreenProps {
  chatId: ChatId;
  /** Drawn at the head of the composer: what goes with a message besides its words. */
  composerLead?: ReactNode;
  /** Whether this is the chat on screen: only that one marks itself read or takes the caret. */
  isUp: boolean;
  /** The chat's tab group as a message goes, and what changed in it; see `ChatConversation`. */
  layoutContext?: () => LayoutRead | undefined;
  /** Puts away a chat no record holds any more, the way deleting one does. */
  onGone: () => void;
  /** Called once the chat's transcript has the words it opened with. */
  onSentStored?: () => void;
  sendContext: () => Promise<
    SessionMessageDataPart.ViewContextDataPart | undefined
  >;
  /** The words that open the chat, while the message they make is on its way. */
  sentPrompt?: string;
  /** Whether the composer takes the caret as it opens; the work beside a chat's column takes it there. */
  takesCaret?: boolean;
}

/**
 * One chat's conversation: its transcript, opening at the end, and a
 * composer that replies in it. Nothing above the transcript: the row over
 * it names the chat, and the top of the scroll is the ask itself. The chat's
 * transcript is in its session, read off the chat's list row, or asked for
 * by the chat's id while the list does not have it.
 */
export function ChatScreen(props: ChatScreenProps) {
  useChatOpenStep(props.chatId, "mount");
  // The session as the chat list has it, which a chat already listed opens
  // on without a request.
  const { data: listedSessionId } = useQuery({
    ...chatListOptions(),
    select: (chats) =>
      chats.find((entry) => entry.id === props.chatId)?.sessionId,
  });
  const { data: listedTitle } = useQuery({
    ...chatListOptions(),
    select: (chats) => chats.find((entry) => entry.id === props.chatId)?.title,
  });
  const chat = useQuery(
    rpcClient.workspace.chats.session.queryOptions({
      // Asked only of a chat the list does not have, yet or any longer.
      enabled: listedSessionId === undefined,
      input: { id: props.chatId },
      // A chat keeps its session for as long as it exists; a chat with none
      // is asked again, since the record that holds it may be on its way.
      refetchInterval: (query) =>
        query.state.data?.sessionId === null ? MISSING_RECHECK_MS : false,
      staleTime: (query) =>
        query.state.data?.sessionId ? Number.POSITIVE_INFINITY : 0,
    }),
  );
  const sessionId = listedSessionId ?? chat.data?.sessionId;
  const hasNoRecord = chat.data !== undefined && !sessionId;
  // A chat still on its way from iCloud Drive is waited for, never gone.
  const syncWait = useChatSyncWait({ chatId: props.chatId, hasNoRecord });
  const isGone = useStaysMissing({
    isMissing: hasNoRecord && syncWait === undefined,
    isThere: Boolean(sessionId),
  });
  // The chat as it was while it was here, for the notice if it goes.
  const wasHere = useRef<{ title: string | undefined } | undefined>(undefined);
  useEffect(() => {
    if (sessionId) {
      wasHere.current = { title: listedTitle ?? wasHere.current?.title };
    }
  }, [sessionId, listedTitle]);
  // A chat that was open here and was deleted elsewhere (on another
  // computer, in another window) goes as a delete here takes it: its tab
  // closes and a toast says so. Nothing here can put it back.
  const goneElsewhere = useEffectEvent(() => {
    const was = wasHere.current;
    if (!isGone || was === undefined || trashedHere.has(props.chatId)) {
      return;
    }
    wasHere.current = undefined;
    toast(
      "The chat was deleted",
      aboutChat(was.title && stripMarkdown(was.title)),
    );
    props.onGone();
  });
  useEffect(() => {
    goneElsewhere();
  }, [isGone]);
  if (!sessionId && (syncWait === "waiting" || syncWait === "not-synced")) {
    return <ChatAbsence onClose={props.onGone} stage={syncWait} />;
  }
  if (!sessionId) {
    return isGone ? (
      <ChatAbsence onClose={props.onGone} stage="gone" />
    ) : (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        <Spinner className="size-5" />
      </div>
    );
  }
  return <ChatScreenOfRecord {...props} sessionId={sessionId} />;
}

function ChatScreenOfRecord({
  chatId,
  composerLead,
  isUp,
  layoutContext,
  onSentStored,
  sendContext,
  sentPrompt,
  sessionId,
  takesCaret,
}: ChatScreenProps & { sessionId: StoreId.Session }) {
  const appWindow = useWindow();
  const groupTab = useGroupTab();
  const info = useQuery(
    rpcClient.workspace.chats.live.info.experimental_liveOptions({
      input: { id: chatId },
    }),
  );
  const folders = useQuery(
    rpcClient.workspace.chats.live.folders.experimental_liveOptions({
      input: { id: chatId },
    }),
  );
  useChatOpenStep(chatId, "session");
  useChatOpenStep(chatId, "details", {
    isReached: info.data !== undefined,
    readAt: info.dataUpdatedAt,
  });
  // The chat as the list beside the tabs knows it, for the newest reply
  // that has landed, which is what marks it read below.
  const { data: chat } = useQuery({
    ...chatListOptions(),
    select: (chats) => chats.find((entry) => entry.id === chatId),
  });
  const [defaultModelURI, , , defaultModelChoice] = useDefaultModelURI();
  const openFile = useContext(FileOpenContext);
  // `mutate` alone: the mutation's result is a new object on every render,
  // and the window context below, which every screen of the chat reads,
  // would be new with it.
  const { mutate: createMessage } = useMutation(createMessageOptions());
  // What was marked in files and moved into this chat's composer goes
  // with its next message, as pills there.
  const groupAsks = useComposerAsks({ chatId, kind: "chat" });
  const { moveTo: moveAsks, remove: removeAsks } = useStagedAskActions();

  // Looking at the chat is what takes its unread mark off. The pane beside
  // the tabs does not clear it on its own.
  useReadOnView({ chat, chatId, isUp });
  // Being looked at in the focused window is what takes its notifications away.
  useChatOnScreen({ chatId, isUp });

  if (info.error instanceof WorkspaceStoppedError) {
    return <ChatsStopped />;
  }
  // A chat already up stays up when a later read of it fails. Its folders are
  // only for what was marked in files, so it opens without them: each is
  // looked for on disk, and one on a drive that doesn't answer takes seconds.
  if (info.error && !info.data) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <Alert className="max-w-md" variant="warning">
          <AlertTitle>This chat couldn’t open</AlertTitle>
          <AlertDescription className="flex flex-col gap-4">
            <DeveloperCause cause={info.error} />
            <div className="flex gap-2">
              <Button
                onClick={() => {
                  void info.refetch();
                  void folders.refetch();
                }}
              >
                Try again
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      </div>
    );
  }
  // A chat whose first message is on its way draws its conversation at
  // once, the words sent standing in it: its model is the one the message
  // went to, which is the default now, and nothing marked waits on its
  // folders yet.
  if (!info.data && sentPrompt === undefined) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner className="size-5" />
      </div>
    );
  }
  const modelURI = info.data?.modelURI ?? defaultModelURI;
  // A chat nobody has sent in yet opens on the default model, choice and all.
  const modelChoice = info.data?.modelURI
    ? info.data.modelChoice
    : defaultModelChoice;
  const reach = folders.data;
  // From this copy of the chat: an open from a chat's transcript is the
  // chat's whatever the window has up at that moment, and never a silent
  // nothing because the group on screen was another's. Where it lands is the
  // gesture's (`openBesideChat`): a plain click, a new tab in front (Open in
  // New Tab, a Shift-click) or one waiting behind (a Cmd-click, a middle
  // click); a menu's split, new tab group or new window asks for a place of
  // the window's own.
  const intoOr = (ask?: OpenAsk): OpenAsk =>
    askedFromChat(
      ask,
      { chat: chatId, ...(groupTab ? { tab: groupTab.id } : {}) },
      { newTabs: "beside" },
    );
  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* The chat stands over its tabs, so what a reply hands over opens
          as a tab under it rather than in place of one: the openers all say
          so, and a line a card asks the conversation lands in this chat. */}
      <div className="min-h-0 flex-1">
        <WindowContext
          value={{
            ...appWindow,
            ask: (prompt) => {
              if (!modelURI) {
                return;
              }
              createMessage({
                id: chatId,
                modelURI,
                prompt,
                sessionId,
              });
            },
            openPage: (url, options) =>
              appWindow.openPage(url, intoOr(options)),
            openScreen: (href, options) => {
              appWindow.openScreen(href, intoOr(options));
            },
            openTabs: (targets, options) => {
              appWindow.openTabs?.(targets, intoOr(options));
            },
            chatId,
          }}
        >
          <FileOpenContext
            value={(path, options) => {
              openFile?.(path, {
                ...intoOr(options),
                ...(options?.place === undefined
                  ? {}
                  : { place: options.place }),
                ...(options?.time === undefined ? {} : { time: options.time }),
              });
            }}
          >
            <PageOpenContext
              value={(url, options) => {
                appWindow.openPage(url, intoOr(options));
              }}
            >
              <ChatSessionProvider sessionId={sessionId} chatId={chatId}>
                <ChatConversation
                  asks={
                    groupAsks.length === 0 || reach === undefined
                      ? undefined
                      : {
                          pills: <AskPills asks={groupAsks} />,
                          take: () => {
                            const part = asksPart(groupAsks, reach);
                            const ids = groupAsks.map((ask) => ask.id);
                            return part
                              ? {
                                  done: (draftId) => {
                                    if (draftId === undefined) {
                                      removeAsks(ids);
                                    } else {
                                      moveAsks(ids, { draftId, kind: "draft" });
                                    }
                                  },
                                  part,
                                }
                              : undefined;
                          },
                        }
                  }
                  // What the chat holds, over the composer.
                  composerLead={composerLead}
                  // Kept past this screen's unmount, so the row in the inbox
                  // can say the chat holds a draft while it does.
                  draftKey={{ chatId, scope: "chat" }}
                  {...(info.data?.computer !== undefined && {
                    keptComputer: info.data.computer,
                  })}
                  selectedModelChoice={modelChoice}
                  modelURIElsewhere={info.data?.modelURIElsewhere}
                  selectedModelURI={modelURI}
                  selectedSessionId={sessionId}
                  {...(layoutContext ? { layoutContext } : {})}
                  onSentStored={onSentStored}
                  sendContext={sendContext}
                  sentPrompt={sentPrompt}
                  takesCaret={takesCaret}
                  chatId={chatId}
                />
              </ChatSessionProvider>
            </PageOpenContext>
          </FileOpenContext>
        </WindowContext>
      </div>
    </div>
  );
}

/**
 * In a chat's place once no run of the workspace's host process follows,
 * so no chat opens until the app restarts: the words of Help's notice for
 * it (`chatsStoppedNotice`), and its restart where Help offers one, which a
 * build that cannot restart itself does not.
 */
function ChatsStopped() {
  const { data: notices = [] } = useQuery(
    rpcClient.notices.live.list.experimental_liveOptions(),
  );
  const canRestart = notices.some(
    ({ action }) => action !== undefined && "restart" in action,
  );
  return (
    <div className="flex h-full items-center justify-center p-6">
      <Alert className="max-w-md" variant="warning">
        <AlertTitle>{APP_NAME} needs to restart</AlertTitle>
        <AlertDescription className="flex flex-col gap-4">
          <p>{`${APP_NAME} ran into a problem and can’t continue your chats until it restarts.`}</p>
          {canRestart && (
            <div className="flex gap-2">
              <Button
                onClick={() => {
                  rpcClient.notices.restart.call().catch((error: unknown) => {
                    toast.error(`Couldn’t restart ${APP_NAME}`, {
                      cause: error,
                    });
                  });
                }}
              >
                Restart
              </Button>
            </div>
          )}
        </AlertDescription>
      </Alert>
    </div>
  );
}

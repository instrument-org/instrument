import { visitIdOf } from "@/shared/window/tab-history";
import { useShowChatFile } from "@/client/hooks/use-show-chat-file";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { type WindowTab } from "@/shared/window/window-tab";
import {
  browserTargetOf,
  type BrowserTargetId,
  type ChatId,
  type StoreId,
} from "@instrument-org/workspace/client";
import { useMutation } from "@tanstack/react-query";
import {
  type ReactNode,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { useChatTasks } from "../window/child-tasks-query";
import { WindowContext } from "../window/context";
import { taskHref } from "../window/tab-location";
import { useWindowTabs } from "../window/window-tabs";
import { type TranscriptSurface, TranscriptSurfaceContext } from "./surface";
import { LiveChatContext, useDrivenTab } from "./transcript-data";
import { usePagePicture } from "./use-page-picture";

type PageTab = Extract<WindowTab, { kind: "page" }>;

/** The driven page's picture, retaken after each thing that changes the page. */
function LivePagePicture({
  page,
  sessionId,
}: {
  page?: string;
  sessionId: StoreId.Session;
}) {
  const newest = useDrivenTab(sessionId);
  if (!newest) {
    return null;
  }
  return (
    <PageShot
      key={newest.id}
      page={page}
      tab={newest}
      targetId={browserTargetOf(visitIdOf(newest))}
    />
  );
}

function PageShot({
  page,
  tab,
  targetId,
}: {
  page: string | undefined;
  tab: PageTab;
  targetId: BrowserTargetId;
}) {
  const url = usePagePicture({
    at: tab.url ?? tab.openedUrl,
    page,
    tab: tab.id,
    targetId,
  });
  // A picture already there when the card comes up is drawn at once.
  const [hasDrawn, setHasDrawn] = useState(url !== undefined);
  if (url === undefined && hasDrawn) {
    setHasDrawn(false);
  }
  // Each page's first picture fades in over the blank ground once it has
  // drawn; a later picture of the page replaces the one before in place. It
  // fills the width from the page's top and is cut off at the bottom, the way
  // a browser shows a page taller than its window.
  return url ? (
    <img
      alt=""
      className={cn(
        "block w-full transition-opacity duration-200",
        !hasDrawn && "opacity-0",
      )}
      data-page-picture={page}
      draggable={false}
      onLoad={() => {
        setHasDrawn(true);
      }}
      src={url}
    />
  ) : null;
}

/** Connects a transcript to the app: its records, its window and its pages. */
export function LiveTranscriptSurface({
  chat,
  children,
}: {
  chat: ChatId;
  children: ReactNode;
}) {
  const appWindow = useContext(WindowContext);
  const showChatFile = useShowChatFile();
  const { allTabs, select } = useWindowTabs();
  const stop = useMutation(rpcClient.workspace.session.stop.mutationOptions());
  const stopCommand = useMutation(
    rpcClient.workspace.chats.backgroundProcesses.stop.mutationOptions(),
  );
  // Every chat's tasks are read once here, so each card shares one subscription.
  useChatTasks(chat);
  const showPage = useMutation(
    rpcClient.workspace.browser.showPage.mutationOptions(),
  );
  const latest = useRef({
    allTabs,
    appWindow,
    chat,
    select,
    showPage,
    showChatFile,
    stop,
    stopCommand,
  });
  useLayoutEffect(() => {
    latest.current = {
      allTabs,
      appWindow,
      chat,
      select,
      showPage,
      showChatFile,
      stop,
      stopCommand,
    };
  });
  const [surface] = useState<TranscriptSurface>(() => ({
    onOpenFile: (path) => {
      latest.current.showChatFile(path);
    },
    onOpenTask: (id) => {
      latest.current.appWindow?.openScreen(taskHref(id, latest.current.chat));
    },
    onOpenUrl: (url) => {
      latest.current.appWindow?.openPage(url);
    },
    onShowPage: (tabId) => {
      // A page with no tab, kept in no group, gets its tab beside the chat
      // first.
      const tab = latest.current.allTabs.find((each) => each.id === tabId);
      if (tab?.group === undefined && tab?.drawnIn === undefined) {
        latest.current.showPage.mutate({ chatId: latest.current.chat, tabId });
        return;
      }
      // In front in its group, as the agent's own `show` does.
      latest.current.select(tabId);
    },
    onStopCommand: ({ id, sessionId }) => {
      latest.current.stopCommand.mutate({
        id: latest.current.chat,
        processId: id,
        sessionId,
      });
    },
    onStopTask: (id) => {
      latest.current.stop.mutate({ id: latest.current.chat, sessionId: id });
    },
    PagePicture: LivePagePicture,
  }));
  const value = useMemo(() => surface, [surface]);
  return (
    <LiveChatContext value={chat}>
      <TranscriptSurfaceContext value={value}>
        {children}
      </TranscriptSurfaceContext>
    </LiveChatContext>
  );
}

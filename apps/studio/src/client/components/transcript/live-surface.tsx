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
  useEffect,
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
import { useTakePagePictures } from "./use-page-picture";

type PageTab = Extract<WindowTab, { kind: "page" }>;

/** How long one picture takes to fade in over the last, which its animation is timed to. */
const FADE_MS = 240;

/** The driven page's picture, retaken as the page changes. */
function LivePagePicture({
  page,
  picture,
  sessionId,
}: {
  page?: string;
  picture?: string;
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
      url={picture}
    />
  );
}

function PageShot({
  page,
  tab,
  targetId,
  url,
}: {
  page: string | undefined;
  tab: PageTab;
  targetId: BrowserTargetId;
  url: string | undefined;
}) {
  useTakePagePictures({
    page: tab.url ?? tab.openedUrl,
    tab: tab.id,
    targetId,
  });
  // The picture all the way in, which the next fades in over. One already
  // there when the card comes up is drawn at once.
  const [settled, setSettled] = useState(url);
  const [loaded, setLoaded] = useState(url);
  if (url === undefined && settled !== undefined) {
    setSettled(undefined);
  }
  useEffect(() => {
    if (loaded === undefined || loaded !== url) {
      return;
    }
    const timer = setTimeout(() => {
      setSettled(loaded);
    }, FADE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [loaded, url]);
  // Each fills the width from the page's top and is cut off at the bottom,
  // the way a browser shows a page taller than its window.
  const look = "absolute inset-x-0 top-0 block w-full";
  return url === undefined ? null : (
    <>
      {settled !== undefined && settled !== url && (
        <img
          alt=""
          className={look}
          draggable={false}
          key={settled}
          src={settled}
        />
      )}
      <img
        alt=""
        className={cn(
          look,
          loaded !== url && "opacity-0",
          // An animation, since a picture loaded before its first paint has
          // no earlier opacity for a transition to start from.
          loaded === url &&
            settled !== url &&
            // The duration alone would have every property transition too.
            "animate-in transition-none duration-[240ms] fade-in-0 motion-reduce:animate-none",
        )}
        data-page-picture={page}
        draggable={false}
        key={url}
        onLoad={() => {
          setLoaded(url);
        }}
        src={url}
      />
    </>
  );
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
  const { allTabs, arriveAt } = useWindowTabs();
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
    arriveAt,
    chat,
    showPage,
    showChatFile,
    stop,
    stopCommand,
  });
  useLayoutEffect(() => {
    latest.current = {
      allTabs,
      appWindow,
      arriveAt,
      chat,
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
      latest.current.arriveAt(tabId);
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

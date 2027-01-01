import { useListedChat } from "@/client/components/window/chat-tab-menu";
import { windowTabsAtom } from "@/client/components/window/window-tabs";
import { keepListening } from "@/client/lib/keep-listening";
import { rpcClient } from "@/client/rpc/client";
import { chatShownIn } from "@/shared/window/tab-model";
import { APP_NAME } from "@instrument-org/shared";
import { type ChatId } from "@instrument-org/workspace/client";
import { useAtomValue } from "jotai";
import { selectAtom } from "jotai/utils";
import { useEffect, useMemo } from "react";

import { chatsUpAtom } from "./chats-up";
import { listenFromHere } from "./listen-from-here";
import { listening, listeningAtom } from "./player";
import { useListenChoices } from "./use-listen-choices";
import { VoiceDownloadToast } from "./voice-download-toast";

/**
 * What the window's reading follows: the voice and speed as they are picked,
 * and its chat, which ends it by closing. One stands in every window with
 * chats, and shows only the voice's download.
 */
export function ListenHost() {
  const { speed, voice } = useListenChoices();
  useEffect(() => {
    listening.setSpeed(speed);
  }, [speed]);
  useEffect(() => {
    listening.setVoice(voice);
  }, [voice]);
  useEffect(() => {
    const controller = new AbortController();
    void keepListening({
      onEach: listenFromHere,
      signal: controller.signal,
      start: (signal) =>
        rpcClient.window.events.listenFromHere.call(undefined, { signal }),
    });
    return () => {
      controller.abort();
    };
  }, []);
  const chatId = useAtomValue(
    useMemo(() => selectAtom(listeningAtom, (now) => now?.chatId), []),
  );
  return (
    <>
      <VoiceDownloadToast />
      {chatId !== undefined && <ReadingChat chatId={chatId} key={chatId} />}
    </>
  );
}

function ReadingChat({ chatId }: { chatId: ChatId }) {
  const isUp = useAtomValue(chatsUpAtom).includes(chatId);
  const isInTab = useAtomValue(
    useMemo(
      () =>
        selectAtom(windowTabsAtom, ({ tabs }) =>
          tabs.some((tab) => chatShownIn(tab) === chatId),
        ),
      [chatId],
    ),
  );
  const isOpen = isUp || isInTab;
  useEffect(() => {
    if (!isOpen) {
      listening.stop();
    }
  }, [isOpen]);
  return <SystemPlayer title={useListedChat(chatId)?.title} />;
}

/** What the system's own player and media keys say of the reading. */
function SystemPlayer({ title = APP_NAME }: { title?: string | undefined }) {
  const now = useAtomValue(listeningAtom);
  const { speed } = useListenChoices();
  useEffect(() => {
    navigator.mediaSession.metadata = new MediaMetadata({
      artist: APP_NAME,
      title,
    });
    return () => {
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.setPositionState();
    };
  }, [title]);
  // The sound itself has a longer length and a silent start, which it would
  // show otherwise.
  const second = Math.floor(now?.position ?? 0);
  const total = now?.total ?? 0;
  const isPlaying = now?.isPlaying;
  useEffect(() => {
    navigator.mediaSession.setPositionState({
      duration: total,
      playbackRate: speed,
      position: Math.min(second, total),
    });
  }, [isPlaying, second, speed, total]);
  useEffect(() => {
    const actions: [MediaSessionAction, MediaSessionActionHandler][] = [
      [
        "seekbackward",
        ({ seekOffset = 10 }) => {
          listening.skip(-seekOffset);
        },
      ],
      [
        "seekforward",
        ({ seekOffset = 10 }) => {
          listening.skip(seekOffset);
        },
      ],
      [
        "seekto",
        ({ seekTime = 0 }) => {
          listening.seek(seekTime);
        },
      ],
      ["stop", listening.stop],
    ];
    for (const [action, handler] of actions) {
      navigator.mediaSession.setActionHandler(action, handler);
    }
    return () => {
      for (const [action] of actions) {
        navigator.mediaSession.setActionHandler(action, null);
      }
    };
  }, []);
  return null;
}

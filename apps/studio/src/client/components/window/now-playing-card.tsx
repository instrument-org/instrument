import { chatsUpAtom } from "@/client/components/listen/chats-up";
import {
  listening,
  listeningAtom,
  type ListeningToReply,
} from "@/client/components/listen/player";
import { PageFavicon } from "@/client/components/favicon";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import { pageIconUrl } from "@/client/lib/favicon-url";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { type NowPlaying } from "@/shared/browser";
import { withoutWww } from "@instrument-org/shared";
import { PlayPauseIcon } from "@/client/components/icons/two-state-icons";
import { formatVideoTime } from "@/client/components/video-skim";
import { SpeakerHighIcon } from "@phosphor-icons/react/SpeakerHigh";
import { useAtomValue } from "jotai";
import { SkipBackIcon } from "@phosphor-icons/react/SkipBack";
import { SkipForwardIcon } from "@phosphor-icons/react/SkipForward";
import { XIcon } from "@phosphor-icons/react/X";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { type ReactNode, useState } from "react";

import { useShowChatGroup } from "./chat-group";
import { useListedChat } from "./chat-tab-menu";

/**
 * What plays out of sight, over the sidebar's foot: a reply being read aloud
 * in a chat that isn't on screen, and the song of a tab nobody is looking at.
 * Main says which song, and that it is gone while its page is on screen
 * (`browser-view/now-playing.ts`).
 */
export function NowPlayingCard() {
  const { data: playing } = useQuery(
    rpcClient.browser.live.nowPlaying.experimental_liveOptions(),
  );
  const reading = useAtomValue(listeningAtom);
  const chatsUp = useAtomValue(chatsUpAtom);
  return (
    <AnimatePresence initial={false}>
      {reading && !chatsUp.includes(reading.chatId) && (
        <Unfolding key="reading">
          <ReadingRow reading={reading} />
        </Unfolding>
      )}
      {playing && (
        <Unfolding key="page">
          <PlayingRow playing={playing} />
        </Unfolding>
      )}
    </AnimatePresence>
  );
}

function Unfolding({ children }: { children: ReactNode }) {
  const isReduced = useReducedMotion() === true;
  return (
    <motion.div
      animate={{ height: "auto", opacity: 1 }}
      className="shrink-0 overflow-hidden"
      data-now-playing=""
      exit={{ height: 0, opacity: 0 }}
      initial={{ height: 0, opacity: 0 }}
      transition={{ duration: isReduced ? 0 : 0.2 }}
    >
      {children}
    </motion.div>
  );
}

/** Shown under the pointer, or once the keyboard is in the card. */
const ON_REACH =
  "hidden group-hover/card:grid group-has-focus-visible/card:grid";

/** The reply being read: its chat, how far in it is, and a press that goes there. */
function ReadingRow({ reading }: { reading: ListeningToReply }) {
  const { chatId, download, isPlaying, position, total } = reading;
  const title = useListedChat(chatId)?.title ?? "Reply";
  const showChat = useShowChatGroup();
  return (
    <Card
      art={
        <div className="grid size-9 place-items-center rounded-md bg-foreground/5 text-foreground/65">
          <SpeakerHighIcon className="size-4.5" />
        </div>
      }
      close="Stop"
      detail={
        download ? (
          "Downloading…"
        ) : (
          <span className="tabular-nums">
            {formatVideoTime(position)} / {formatVideoTime(total)}
          </span>
        )
      }
      onClose={listening.stop}
      onShow={() => {
        showChat(chatId);
      }}
      title={title}
    >
      <Control
        icon={<PlayPauseIcon className="size-4" isPlaying={isPlaying} />}
        label={isPlaying ? "Pause" : "Play"}
        onPress={listening.toggle}
      />
    </Card>
  );
}

/**
 * A card's face: its picture, title and line, with Close under the pointer
 * and its controls at the end. A press anywhere else goes to what plays.
 */
function Card({
  art,
  children,
  close,
  detail,
  onClose,
  onShow,
  title,
}: {
  art: ReactNode;
  children: ReactNode;
  /** What its corner button says. */
  close: string;
  detail: ReactNode;
  onClose: () => void;
  onShow: () => void;
  title: string;
}) {
  return (
    <div className="py-2 pr-1 pl-2">
      <div
        aria-label="Now playing"
        className="group/card relative flex items-center gap-2.5 rounded-lg bg-card p-2 shadow-xs ring-1 ring-black/[0.04]"
        role="group"
      >
        <button
          aria-label={`Show ${title}`}
          className="absolute inset-0 rounded-lg"
          onClick={onShow}
          type="button"
        />
        <div className="pointer-events-none relative shrink-0">
          {art}
          <ToolbarTooltip label={close}>
            <button
              className={cn(
                "pointer-events-auto absolute -top-1.5 -left-1.5 size-4 place-items-center rounded-full bg-foreground text-background",
                ON_REACH,
              )}
              onClick={onClose}
              type="button"
            >
              <XIcon className="size-2.5" />
            </button>
          </ToolbarTooltip>
        </div>
        <div className="pointer-events-none min-w-0 flex-1">
          <div className="truncate text-[13px] leading-5 font-medium text-foreground/85">
            {title}
          </div>
          <div className="truncate text-xs text-muted-foreground">{detail}</div>
        </div>
        <div className="relative flex shrink-0 items-center">{children}</div>
      </div>
    </div>
  );
}

function PlayingRow({ playing }: { playing: NowPlaying }) {
  const { artist, canGoBack, canGoOn, isPlaying, targetId, title, url } =
    playing;
  const show = useMutation(rpcClient.browser.showNowPlaying.mutationOptions());
  const close = useMutation(
    rpcClient.browser.closeNowPlaying.mutationOptions(),
  );
  const control = useMutation(
    rpcClient.browser.controlNowPlaying.mutationOptions(),
  );
  const site = withoutWww(URL.parse(url)?.hostname ?? "");
  return (
    <Card
      art={
        <Artwork key={`${url} ${playing.artwork ?? ""}`} playing={playing} />
      }
      close="Close"
      detail={artist || site}
      onClose={() => {
        close.mutate({ targetId });
      }}
      onShow={() => {
        show.mutate({ targetId });
      }}
      title={title}
    >
      {canGoBack && (
        <Control
          className={ON_REACH}
          icon={<SkipBackIcon className="size-4" weight="fill" />}
          label="Previous Track"
          onPress={() => {
            control.mutate({ action: "previoustrack", targetId });
          }}
        />
      )}
      {canGoOn && (
        <Control
          className={ON_REACH}
          icon={<SkipForwardIcon className="size-4" weight="fill" />}
          label="Next Track"
          onPress={() => {
            control.mutate({ action: "nexttrack", targetId });
          }}
        />
      )}
      <Control
        icon={<PlayPauseIcon className="size-4" isPlaying={isPlaying} />}
        label={isPlaying ? "Pause" : "Play"}
        onPress={() => {
          control.mutate({
            action: isPlaying ? "pause" : "play",
            targetId,
          });
        }}
      />
    </Card>
  );
}

function Control({
  className,
  icon,
  label,
  onPress,
}: {
  className?: string;
  icon: ReactNode;
  label: string;
  onPress: () => void;
}) {
  return (
    <ToolbarTooltip label={label}>
      <button
        className={cn(
          "grid size-7 place-items-center rounded-md text-foreground/70 hover:bg-foreground/8 hover:text-foreground",
          className,
        )}
        onClick={onPress}
        type="button"
      >
        {icon}
      </button>
    </ToolbarTooltip>
  );
}

/** The song's picture, or its site's icon where the page names none that loads. */
function Artwork({ playing }: { playing: NowPlaying }) {
  const { artwork, url } = playing;
  const [isMissing, setIsMissing] = useState(false);
  const size = "size-9 rounded-md";
  return artwork && !isMissing ? (
    <img
      alt=""
      className={cn(size, "object-cover")}
      draggable={false}
      onError={() => {
        setIsMissing(true);
      }}
      src={pageIconUrl(artwork, url)}
    />
  ) : (
    <div className={cn(size, "grid place-items-center bg-foreground/5")}>
      <PageFavicon className="size-5" hasTooltip={false} url={url} />
    </div>
  );
}

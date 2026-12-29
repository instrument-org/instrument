import { PageFavicon } from "@/client/components/favicon";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import { pageIconUrl } from "@/client/lib/favicon-url";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { type NowPlaying } from "@/shared/browser";
import { withoutWww } from "@instrument-org/shared";
import { type Icon } from "@phosphor-icons/react";
import { PauseIcon } from "@phosphor-icons/react/Pause";
import { PlayIcon } from "@phosphor-icons/react/Play";
import { SkipBackIcon } from "@phosphor-icons/react/SkipBack";
import { SkipForwardIcon } from "@phosphor-icons/react/SkipForward";
import { XIcon } from "@phosphor-icons/react/X";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useState } from "react";

/**
 * What plays in a tab nobody is looking at, over the sidebar's foot: its song
 * and a pause button, with Previous, Next and Close under the pointer. A
 * press anywhere else goes to the page. Main says what it shows, and that it
 * is gone while its page is on screen (`browser-view/now-playing.ts`).
 */
export function NowPlayingCard() {
  const { data: playing } = useQuery(
    rpcClient.browser.live.nowPlaying.experimental_liveOptions(),
  );
  const isReduced = useReducedMotion() === true;
  return (
    <AnimatePresence initial={false}>
      {playing && (
        <motion.div
          animate={{ height: "auto", opacity: 1 }}
          className="shrink-0 overflow-hidden"
          data-now-playing=""
          exit={{ height: 0, opacity: 0 }}
          initial={{ height: 0, opacity: 0 }}
          transition={{ duration: isReduced ? 0 : 0.2 }}
        >
          <PlayingRow playing={playing} />
        </motion.div>
      )}
    </AnimatePresence>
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
  // Shown under the pointer, or once the keyboard is in the card.
  const onReach =
    "hidden group-hover/card:grid group-has-focus-visible/card:grid";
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
          onClick={() => {
            show.mutate({ targetId });
          }}
          type="button"
        />
        <div className="pointer-events-none relative shrink-0">
          <Artwork key={`${url} ${playing.artwork ?? ""}`} playing={playing} />
          <ToolbarTooltip label="Close">
            <button
              className={cn(
                "pointer-events-auto absolute -top-1.5 -left-1.5 size-4 place-items-center rounded-full bg-foreground text-background",
                onReach,
              )}
              onClick={() => {
                close.mutate({ targetId });
              }}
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
          <div className="truncate text-xs text-muted-foreground">
            {artist || site}
          </div>
        </div>
        <div className="relative flex shrink-0 items-center">
          {canGoBack && (
            <Control
              className={onReach}
              icon={SkipBackIcon}
              label="Previous Track"
              onPress={() => {
                control.mutate({ action: "previoustrack", targetId });
              }}
            />
          )}
          {canGoOn && (
            <Control
              className={onReach}
              icon={SkipForwardIcon}
              label="Next Track"
              onPress={() => {
                control.mutate({ action: "nexttrack", targetId });
              }}
            />
          )}
          <Control
            icon={isPlaying ? PauseIcon : PlayIcon}
            label={isPlaying ? "Pause" : "Play"}
            onPress={() => {
              control.mutate({
                action: isPlaying ? "pause" : "play",
                targetId,
              });
            }}
          />
        </div>
      </div>
    </div>
  );
}

function Control({
  className,
  icon: Glyph,
  label,
  onPress,
}: {
  className?: string;
  icon: Icon;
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
        <Glyph className="size-4" weight="fill" />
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

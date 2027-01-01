import {
  type Listening,
  listening,
  listeningAtom,
} from "@/client/components/listen/player";
import { PlayPauseIcon } from "@/client/components/icons/two-state-icons";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { formatVideoTime } from "@/client/components/video-skim";
import { useOpenSettings } from "@/client/components/window/use-open-settings";
import { toast } from "@/client/lib/toast";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { SPEECH_SPEEDS } from "@instrument-org/shared/speech";
import { type ChatId } from "@instrument-org/workspace/client";
import { XIcon } from "@phosphor-icons/react/X";
import { useMutation } from "@tanstack/react-query";
import { SeekIcon } from "@videojs/react/icons";
import { useAtomValue } from "jotai";
import { selectAtom } from "jotai/utils";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { useListenChoices } from "./use-listen-choices";

const SKIP_SECONDS = 10;
/** What ← and → move the timeline by. */
const ARROW_SECONDS = 5;

/** Whether this window reads one of a chat's replies aloud, once its words are ready. */
function useIsReadingFrom(chatId: ChatId) {
  return useAtomValue(
    useMemo(
      () =>
        selectAtom(
          listeningAtom,
          (now) => now?.chatId === chatId && now.total > 0,
        ),
      [chatId],
    ),
  );
}

/**
 * Whether the chat makes room for the player over its top, which its first
 * lines need. Lines further down stay where they are as the room comes and
 * goes, so the button that was pressed stays under the pointer.
 */
export function usePlayerRoom({
  chatId,
  contentRef,
  isBelowFind,
}: {
  chatId: ChatId;
  /** The transcript, whose top padding is the room. */
  contentRef: RefObject<HTMLElement | null>;
  /** The find card is up, which has room of its own. */
  isBelowFind: boolean;
}) {
  const isReading = useIsReadingFrom(chatId);
  const before = useRef<{ isReading: boolean; room: number }>(undefined);
  useLayoutEffect(() => {
    const content = contentRef.current;
    const viewport = content?.closest("[data-transcript]");
    if (!content || !viewport) {
      return;
    }
    const room = Number.parseFloat(getComputedStyle(content).paddingTop);
    const was = before.current;
    before.current = { isReading, room };
    if (was && was.isReading !== isReading && viewport.scrollTop > 0) {
      viewport.scrollTop += room - was.room;
    }
  }, [contentRef, isBelowFind, isReading]);
  return isReading;
}

/**
 * The player of the reply being read aloud, over the top of its chat: back
 * and ahead, the timeline, the speed and, under the pointer, Stop. It leaves
 * when the reply ends.
 */
export function ReplyPlayer({
  chatId,
  isBelowFind,
  style,
}: {
  chatId: ChatId;
  /** The find card is up, which has the top of the chat. */
  isBelowFind: boolean;
  /** The room the conversation gives up beside it, which the player keeps out of too. */
  style?: CSSProperties | undefined;
}) {
  const reading = useAtomValue(listeningAtom);
  const isShown = useIsReadingFrom(chatId);
  const now = isShown ? reading : undefined;
  const isReduced = useReducedMotion() === true;
  return (
    <AnimatePresence initial={false}>
      {now && (
        <motion.div
          animate={{ opacity: 1, y: 0 }}
          className={cn(
            "pointer-events-none absolute inset-x-0 top-0 z-10 flex justify-center",
            isBelowFind
              ? "pt-14"
              : // Under the button of the chat's files where the two would meet.
                "pt-2 @max-3xl/chat-pane:[[data-chat-card]~*_&]:pt-12",
          )}
          style={style}
          exit={{ opacity: 0, y: isReduced ? 0 : -8 }}
          initial={{ opacity: 0, y: isReduced ? 0 : -8 }}
          transition={{ duration: isReduced ? 0 : 0.18 }}
        >
          <div className="absolute top-0 right-3 -bottom-8 left-0 bg-linear-to-b from-background from-55% to-transparent" />
          <div className="flex min-w-0 flex-1 justify-center px-4">
            <Player now={now} />
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Player({ now }: { now: Listening }) {
  return (
    <div
      aria-label="Listening to a reply"
      className="group/player pointer-events-auto relative w-98 max-w-full"
      role="group"
    >
      <div className="flex h-11 items-center rounded-full bg-card px-2 text-foreground shadow-float-sm">
        <SkipButton seconds={-SKIP_SECONDS} />
        <PlayerButton
          label={now.isPlaying ? "Pause" : "Play"}
          onPress={listening.toggle}
        >
          <PlayPauseIcon className="size-5" isPlaying={now.isPlaying} />
        </PlayerButton>
        <SkipButton seconds={SKIP_SECONDS} />
        <Timeline now={now} />
        <SpeedMenu />
      </div>
      <ToolbarTooltip label="Stop">
        <button
          className="absolute -top-1.5 -left-0.5 grid size-4.5 place-items-center rounded-full bg-foreground text-background opacity-0 group-hover/player:opacity-100 group-has-focus-visible/player:opacity-100"
          onClick={listening.stop}
          type="button"
        >
          <XIcon className="size-2.5" weight="bold" />
        </button>
      </ToolbarTooltip>
    </div>
  );
}

function PlayerButton({
  children,
  className,
  label,
  onPress,
}: {
  children: ReactNode;
  className?: string;
  label: string;
  onPress: () => void;
}) {
  return (
    <ToolbarTooltip label={label}>
      <button
        className={cn(
          "grid size-8 shrink-0 place-items-center rounded-full hover:bg-foreground/6",
          className,
        )}
        onClick={onPress}
        type="button"
      >
        {children}
      </button>
    </ToolbarTooltip>
  );
}

/** Skips back or ahead, with the mark the app's sound player has. */
function SkipButton({ seconds }: { seconds: number }) {
  const isBack = seconds < 0;
  return (
    <PlayerButton
      className="text-foreground/70 hover:text-foreground"
      label={isBack ? "Back 10 Seconds" : "Ahead 10 Seconds"}
      onPress={() => {
        listening.skip(seconds);
      }}
    >
      <span className="relative">
        <SeekIcon className={cn("size-4.5", isBack && "-scale-x-100")} />
        <span
          className={cn(
            "absolute -bottom-0.75 text-[10px] leading-3 font-semibold tracking-tighter tabular-nums",
            isBack ? "-left-px" : "-right-px",
          )}
        >
          {SKIP_SECONDS}
        </span>
      </span>
    </PlayerButton>
  );
}

/** The timeline with its times, which goes where it is pressed or let go of. */
function Timeline({ now: { position, total } }: { now: Listening }) {
  const [draggedTo, setDraggedTo] = useState<number>();
  const at = draggedTo ?? position;
  const part = total === 0 ? 0 : Math.min(1, at / total);
  const placeOf = (event: React.PointerEvent<HTMLElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(1, (event.clientX - left) / width)) * total;
  };
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2 pr-1.5 pl-2 text-xs text-muted-foreground tabular-nums">
      <span>{formatVideoTime(at)}</span>
      <div
        aria-label="Position"
        aria-valuemax={Math.round(total)}
        aria-valuemin={0}
        aria-valuenow={Math.round(at)}
        aria-valuetext={`${formatVideoTime(at)} of ${formatVideoTime(total)}`}
        className="group/line relative flex h-8 min-w-6 flex-1 cursor-default touch-none items-center rounded-sm"
        onKeyDown={(event) => {
          const to = {
            ArrowLeft: position - ARROW_SECONDS,
            ArrowRight: position + ARROW_SECONDS,
            Home: 0,
          }[event.key];
          if (to !== undefined) {
            event.preventDefault();
            event.stopPropagation();
            listening.seek(to);
          }
        }}
        onLostPointerCapture={() => {
          setDraggedTo(undefined);
        }}
        onPointerDown={(event) => {
          if (event.button === 0) {
            event.currentTarget.setPointerCapture(event.pointerId);
            setDraggedTo(placeOf(event));
          }
        }}
        onPointerMove={(event) => {
          if (draggedTo !== undefined) {
            setDraggedTo(placeOf(event));
          }
        }}
        onPointerUp={(event) => {
          if (draggedTo !== undefined) {
            listening.seek(placeOf(event));
          }
        }}
        role="slider"
        tabIndex={0}
      >
        <div className="h-1 w-full overflow-hidden rounded-full bg-foreground/10">
          <div
            className="h-full rounded-full bg-foreground/70"
            style={{ width: `${part * 100}%` }}
          />
        </div>
        <div
          className="absolute size-2.5 -translate-x-1/2 rounded-full bg-foreground opacity-0 group-hover/line:opacity-100 group-focus-visible/line:opacity-100"
          style={{ left: `${part * 100}%` }}
        />
      </div>
      <span>{formatVideoTime(total)}</span>
    </div>
  );
}

function SpeedMenu() {
  const { speed } = useListenChoices();
  const openSettings = useOpenSettings();
  const setSpeed = useMutation(
    rpcClient.listen.setSpeed.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t change the speed", { cause: error });
      },
    }),
  );
  return (
    <DropdownMenu>
      <ToolbarTooltip label="Speed">
        <DropdownMenuTrigger asChild>
          <button
            aria-label={`Speed, ${speed}×`}
            className="grid h-8 min-w-10 shrink-0 place-items-center rounded-full px-1.5 text-[13px] font-medium tabular-nums hover:bg-foreground/6 data-[state=open]:bg-foreground/6"
            type="button"
          >
            {speed}×
          </button>
        </DropdownMenuTrigger>
      </ToolbarTooltip>
      <DropdownMenuContent align="end" className="w-40" sideOffset={8}>
        {SPEECH_SPEEDS.map((each) => (
          <DropdownMenuCheckboxItem
            checked={each === speed}
            key={each}
            onSelect={() => {
              setSpeed.mutate({ speed: each });
            }}
          >
            {each}×
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => {
            openSettings({ setting: "listen-voice" });
          }}
        >
          Change Voice…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

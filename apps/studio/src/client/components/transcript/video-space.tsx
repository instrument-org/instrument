import { shownName } from "@instrument-org/shared";
import { useComputersHolding } from "@/client/hooks/use-computers-holding";
import { useShowChatFile } from "@/client/hooks/use-show-chat-file";
import { clipName } from "@/client/lib/clip-name";
import { getComputerFileUrl } from "@/client/lib/computer-file-url";
import { formatElapsed } from "@/client/lib/format-time";
import { cn } from "@/client/lib/utils";
import { makerOfModel } from "@/shared/activity-timeline";
import {
  type ChatId,
  type SessionMessageDataPart,
  type TurnStep,
  type TurnVideos,
  videoOutcomeLine,
} from "@instrument-org/workspace/client";
import { ArrowDownIcon } from "@phosphor-icons/react/ArrowDown";
import { DesktopIcon } from "@phosphor-icons/react/Desktop";
import { VideoCameraSlashIcon } from "@phosphor-icons/react/VideoCameraSlash";
import { WarningIcon } from "@phosphor-icons/react/Warning";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { AbsentFileCard } from "../absent-file-card";
import { WorkingMark } from "../icons/working-mark";
import { ImageWaitBloom } from "../message-part/image-wait-bloom";
import { MiddleOrOptionClickOpens } from "../middle-or-option-click-opens";
import { ModelMakerIcon } from "../model-maker-icon";
import { ShimmerSweep } from "../shimmer-sweep";
import { VideoCard } from "../video-card";
import { RowLine } from "./activity-row";
import { FOLD_TRANSITION } from "./card-motion";
import { useTicking, usePassed } from "./time";
import {
  useTranscriptHostPaths,
  useVideosInTheMaking,
} from "./transcript-data";
import { useShowRow } from "./use-show-row";

type VideoOutcome = SessionMessageDataPart.VideoOutcome;

/** The most room a video takes, alone and beside others. */
const LONE_MAX = { height: 400, width: 400 };
const BESIDE_MAX = { height: 240, width: 280 };
/** The gap between videos beside one another, `gap-x-2`. */
const BESIDE_GAP = 8;

const WIDE = 16 / 9;

/** How far off the shape asked for a clip can be and still fill its space, cropped by that much. */
const SAME_SHAPE = 0.04;

/** How long a clip gets to draw its first picture before its space stops waiting for one. */
const STILL_TIMEOUT_MS = 5000;

/** How long after a call ends the list of videos being made may not have it yet. */
const LISTED_WITHIN_MS = 10_000;

/** Providers finish a video within a day or not at all (`GIVE_UP_MS`). */
const DAY_MS = 86_400_000;

const quietIcon = "size-4 text-muted-foreground";

/** The videos a turn's calls asked for, side by side where there are several. */
export function VideoSpaces({
  chatId,
  steps,
  videos,
}: {
  chatId: ChatId;
  steps: readonly TurnStep[];
  videos: TurnVideos | undefined;
}) {
  return (
    <div className="flex flex-wrap items-start gap-x-2 gap-y-1">
      {steps.map((step) => (
        <VideoSpace
          chatId={chatId}
          isLone={steps.length === 1}
          key={step.metadata.id}
          step={step}
          videos={videos}
        />
      ))}
    </div>
  );
}

/** The clips that came in a turn whose spaces are further up, or that have none. */
export function LandedClips({
  arriving,
  chatId,
  clips,
}: {
  arriving: TurnVideos["arriving"];
  chatId: ChatId;
  clips: TurnVideos["landed"];
}) {
  const isArriving = useIsArriving(arriving);
  return clips.length === 0 || isArriving ? null : (
    <div className="flex flex-wrap items-start gap-x-2 gap-y-1">
      {clips.map(({ aspectRatio, outcome }) => (
        <VideoBox
          asked={ratioOf(aspectRatio)}
          chatId={chatId}
          isLone={clips.length === 1}
          key={outcome.id}
          model={outcome.model.name}
          shows={{ is: "made", outcome }}
          videoId={outcome.id}
        />
      ))}
    </div>
  );
}

/** Whether a clip still waits for the reply that brings it to say something. */
function useIsArriving(arriving: TurnVideos["arriving"]): boolean {
  const isLate = usePassed(arriving?.by?.getTime());
  return arriving !== undefined && !isLate;
}

/** What a video's box shows. */
type Shows =
  | { computer?: string; is: "making"; since: Date }
  | { is: "made"; outcome: VideoOutcome }
  | { is: "unmade"; outcome: VideoOutcome };

/** What a space comes to where no box is drawn: one quiet line. */
type Line =
  | { is: "below"; turn: string }
  | { is: "failed-below"; outcome: VideoOutcome }
  | { is: "gone" }
  | { is: "in-chat" };

/**
 * The space a call's video fills: the clip's own shape from the moment the
 * provider has the request, waiting in it until there is a clip, which takes
 * the same box. Once the chat has moved on and been handed the clip further
 * down, the space closes to a line that goes to it.
 */
function VideoSpace({
  chatId,
  isLone,
  step,
  videos,
}: {
  chatId: ChatId;
  isLone: boolean;
  step: TurnStep;
  videos: TurnVideos | undefined;
}) {
  const { id } = step.metadata;
  const stands = useWhereItStands(step, videos);
  const isReduced = useReducedMotion();
  const transition = isReduced ? { duration: 0 } : FOLD_TRANSITION;
  const line = useRef<HTMLDivElement>(null);
  const showRow = useShowRow();
  const path = step.video?.path ?? "";
  return (
    <AnimatePresence initial={false}>
      {"box" in stands ? (
        <VideoBox
          asked={ratioOf(step.video?.aspectRatio)}
          chatId={chatId}
          isLone={isLone}
          key="box"
          model={stands.model ?? ""}
          shows={stands.box}
          videoId={id}
        />
      ) : (
        <motion.div
          animate={{ height: "auto", opacity: 1 }}
          className="w-full overflow-hidden"
          initial={{ height: 0, opacity: 0 }}
          key="line"
          ref={line}
          transition={transition}
        >
          <SpaceLine
            line={stands.line}
            name={clipName({
              explanation: step.explanation,
              otherwise: shownName(path),
            })}
            onShow={(turn) => {
              void showRow(line.current, { selector: boxSelector(id), turn });
            }}
          />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function SpaceLine({
  line,
  name,
  onShow,
}: {
  line: Line;
  name: string;
  onShow: (turn: string) => void;
}) {
  switch (line.is) {
    case "below": {
      return (
        <RowLine
          isJump
          label={`${name} is below`}
          mark={<ArrowDownIcon className={quietIcon} />}
          onClick={() => {
            onShow(line.turn);
          }}
        />
      );
    }
    case "failed-below": {
      return (
        <RowLine label={videoOutcomeLine(line.outcome)} mark={<UnmadeMark />} />
      );
    }
    case "gone": {
      return (
        <RowLine
          label="Video unavailable"
          mark={<VideoCameraSlashIcon className={quietIcon} />}
        />
      );
    }
    case "in-chat": {
      return (
        <RowLine
          label="Check the chat for this video"
          mark={<ArrowDownIcon className={quietIcon} />}
        />
      );
    }
  }
}

function UnmadeMark() {
  return (
    <WarningIcon className="size-4 shrink-0 text-warning-700 dark:text-warning-300" />
  );
}

/** Finds a video's box in a transcript, by the call that asked for it. */
export function boxSelector(videoId: string) {
  return `[data-video-box="${CSS.escape(videoId)}"]`;
}

/**
 * Where a call's video stands: by what the chat was told of it, else by this
 * computer's list of the videos it asked for, which has what came of one a
 * moment before the chat does.
 */
function useWhereItStands(
  step: TurnStep,
  videos: TurnVideos | undefined,
): { box: Shows; model: string | undefined } | { line: Line } {
  const { createdAt, endedAt, id, startedAt } = step.metadata;
  const listed = useVideosInTheMaking();
  const job = listed?.find((each) => each.id === id);
  const news = videos?.came[id];
  // The space stays until there is a clip below for it to point to.
  const isArriving = useIsArriving(news?.arriving) && news?.isBelow === true;
  const told = isArriving ? undefined : news;
  // A job goes from the list as the chat is told, and the two arrive apart,
  // so what came of it is kept until the chat's word is here.
  const [heard, setHeard] = useState<VideoOutcome>();
  if (job?.outcome && job.outcome !== heard) {
    setHeard(job.outcome);
  }
  const isListedByNow = usePassed(
    (endedAt ?? createdAt).getTime() + LISTED_WITHIN_MS,
  );
  const isOld = usePassed(createdAt.getTime() + DAY_MS);

  if (told?.isBelow) {
    return {
      line:
        told.outcome.status === "made"
          ? { is: "below", turn: told.toldIn }
          : { is: "failed-below", outcome: told.outcome },
    };
  }
  const outcome =
    told?.outcome ??
    // One the person has written past is handed over further down.
    (videos?.isInLastReply ? (job?.outcome ?? heard) : undefined);
  const model =
    step.video?.model ?? (job ?? news?.outcome ?? heard)?.model.name;
  if (outcome) {
    return {
      box: { is: outcome.status === "made" ? "made" : "unmade", outcome },
      model,
    };
  }
  const since = job?.startedAt ?? startedAt ?? createdAt;
  const on = videos?.askedOn;
  if (!job && !isArriving && on && !on.here) {
    return isOld
      ? { line: { is: "gone" } }
      : { box: { computer: on.name, is: "making", since }, model };
  }
  if (job || heard || isArriving || !listed || !isListedByNow) {
    return { box: { is: "making", since }, model };
  }
  return { line: { is: step.video?.byTask ? "in-chat" : "gone" } };
}

/**
 * One video at the size it takes in the chat, with a line under it: waiting,
 * made, or not to be. The clip and its wait share the box, and the wait stays
 * over the clip until there is a picture of it to see, so nothing moves and
 * nothing is blank in between.
 */
function VideoBox({
  asked,
  chatId,
  isLone,
  model,
  shows,
  videoId,
}: {
  /** The shape asked for, width over height. */
  asked: number;
  chatId: ChatId;
  isLone: boolean;
  model: string;
  shows: Shows;
  videoId: string;
}) {
  const isReduced = useReducedMotion();
  const isMaking = shows.is === "making";
  const [hasWaited, setHasWaited] = useState(isMaking);
  if (isMaking && !hasWaited) {
    setHasWaited(true);
  }
  const [isStillUp, setIsStillUp] = useState(false);
  const [own, setOwn] = useState<number>();
  const isMade = shows.is === "made";
  useEffect(() => {
    if (!isMade || isStillUp) {
      return;
    }
    const timer = window.setTimeout(() => {
      setIsStillUp(true);
    }, STILL_TIMEOUT_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [isMade, isStillUp]);
  const ratio =
    own !== undefined && Math.abs(own / asked - 1) > SAME_SHAPE ? own : asked;
  const max = isLone ? LONE_MAX : BESIDE_MAX;
  const isWaiting = isMaking || (isMade && hasWaited && !isStillUp);
  return (
    <motion.div
      className={cn(
        "relative flex min-w-0 flex-col",
        hasWaited &&
          "motion-safe:transition-[max-width] motion-safe:duration-300",
      )}
      data-video-box={videoId}
      exit={{ height: 0, opacity: 0, overflow: "hidden" }}
      style={{
        maxWidth: Math.min(max.width, max.height * ratio),
        width: isLone ? "100%" : `calc(50% - ${(BESIDE_GAP / 2).toString()}px)`,
      }}
      transition={isReduced ? { duration: 0 } : FOLD_TRANSITION}
    >
      {shows.is === "made" ? (
        <MadeClip
          chatId={chatId}
          model={model}
          onShape={({ height, width }) => {
            setOwn(width / height);
          }}
          onStill={() => {
            setIsStillUp(true);
          }}
          outcome={shows.outcome}
          ratio={ratio}
        />
      ) : (
        <>
          <Frame ratio={ratio}>
            {shows.is === "unmade" && (
              <span className="flex items-center gap-2 px-4 text-sm text-muted-foreground @max-[13.5rem]:flex-col @max-[13.5rem]:gap-1 @max-[13.5rem]:px-2 @max-[13.5rem]:text-center @max-[13.5rem]:text-xs">
                <UnmadeMark />
                <span className="@max-[7rem]:sr-only">
                  {videoOutcomeLine(shows.outcome)}
                </span>
              </span>
            )}
          </Frame>
          <span className="mt-1 h-6 truncate text-xs/6 text-muted-foreground">
            {model}
          </span>
        </>
      )}
      <AnimatePresence initial={false}>
        {isWaiting && (
          <motion.div
            className="pointer-events-none absolute inset-x-0 top-0 bottom-7"
            exit={{ opacity: 0 }}
            transition={{ duration: isReduced ? 0 : 0.3 }}
          >
            <Waiting
              computer={isMaking ? shows.computer : undefined}
              since={isMaking ? shows.since : undefined}
            />
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

/** An empty box of a video's shape. */
function Frame({ children, ratio }: { children?: ReactNode; ratio: number }) {
  return (
    <span
      className="@container grid place-items-center overflow-hidden rounded-xl bg-foreground/3 ring-1 ring-black/5 dark:ring-white/10"
      style={{ aspectRatio: ratio }}
    >
      {children}
    </span>
  );
}

/** A video on its way: the bloom, and over it that it is being made and for how long. */
function Waiting({
  computer,
  since: givenSince,
}: {
  /** The other computer it is being made on, which this one hears nothing from until the chat does. */
  computer: string | undefined;
  /** When it was asked for; absent once it is made, which stops the clock. */
  since: Date | undefined;
}) {
  const [since, setSince] = useState(givenSince);
  if (givenSince && givenSince !== since) {
    setSince(givenSince);
  }
  const now = useTicking(givenSince !== undefined);
  const label =
    computer === undefined ? "Making a video" : `Being made on ${computer}`;
  return (
    <span
      className="@container grid size-full place-items-center overflow-hidden rounded-xl bg-background ring-1 ring-black/5 dark:ring-white/10"
      data-slot="video-wait"
    >
      <span className="absolute inset-0 rounded-xl bg-foreground/3" />
      {computer === undefined && (
        <span className="absolute inset-0 overflow-hidden rounded-xl">
          <ImageWaitBloom fallback={null} />
        </span>
      )}
      <span className="relative flex max-w-[calc(100%-1rem)] items-center gap-2 rounded-full bg-background px-3.5 py-1.5 text-sm shadow-sm @max-[6.5rem]:gap-1 @max-[6.5rem]:px-2 dark:ring-1 dark:ring-white/10">
        {computer === undefined ? (
          <WorkingMark />
        ) : (
          <DesktopIcon className="size-4 shrink-0 text-muted-foreground" />
        )}
        <span
          className={cn(
            "min-w-0 truncate @max-[13.5rem]:sr-only",
            computer === undefined
              ? "brand-shiny-text"
              : "text-muted-foreground",
          )}
        >
          {label}
          {computer === undefined && <ShimmerSweep text={label} />}
        </span>
        {since && (
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {formatElapsed(now - since.getTime())}
          </span>
        )}
      </span>
    </span>
  );
}

/** A clip the chat was handed, drawn from its file at the shape of its space. */
function MadeClip({
  chatId,
  model,
  onShape,
  onStill,
  outcome: { id, path },
  ratio,
}: {
  chatId: ChatId;
  model: string;
  onShape: (shape: { height: number; width: number }) => void;
  onStill: () => void;
  outcome: VideoOutcome;
  ratio: number;
}) {
  const showChatFile = useShowChatFile();
  const hostPath = useTranscriptHostPaths([path], chatId)[path];
  const computer = useComputersHolding(chatId, hostPath === null ? [path] : [])[
    path
  ];
  const filename = shownName(path);
  if (hostPath === undefined) {
    return (
      <>
        <Frame ratio={ratio} />
        <span className="mt-1 h-6 truncate text-xs/6 text-muted-foreground">
          {filename}
        </span>
      </>
    );
  }
  if (hostPath === null) {
    return (
      <AbsentFileCard
        absence="missing"
        box={{ aspectRatio: ratio }}
        filename={filename}
        missingGlyph={VideoCameraSlashIcon}
        outer={{ width: "100%" }}
        slot="video-card"
        {...(computer !== undefined && { label: `On ${computer}` })}
      />
    );
  }
  const maker = makerOfModel(model.toLowerCase().replaceAll(/\s+/g, "-"));
  return (
    <MiddleOrOptionClickOpens target={{ chatId, kind: "path", path }}>
      <VideoCard
        detail={
          <>
            {maker !== undefined && (
              <ModelMakerIcon author={maker} className="mr-1 size-3.5" />
            )}
            {model}
          </>
        }
        file={{
          chatFile: { chatId, filePath: path },
          filename,
          hostPath,
          url: getComputerFileUrl({ hostPath, version: id }),
        }}
        onOpen={(at) => {
          showChatFile(path, at === undefined ? undefined : { time: at });
        }}
        onShape={onShape}
        onStill={onStill}
        ratio={ratio}
      />
    </MiddleOrOptionClickOpens>
  );
}

/** Width over height of an aspect ratio as a call gives it, wide where it gives none that reads. */
function ratioOf(aspectRatio: string | undefined): number {
  const [width, height] = (aspectRatio ?? "").split(":").map(Number);
  return width && height ? width / height : WIDE;
}

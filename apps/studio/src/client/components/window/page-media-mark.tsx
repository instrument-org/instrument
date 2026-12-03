import { rpcClient } from "@/client/rpc/client";
import { type PageMedia } from "@/shared/browser";
import { PictureInPictureIcon } from "@phosphor-icons/react/PictureInPicture";
import { SpeakerHighIcon } from "@phosphor-icons/react/SpeakerHigh";
import { SpeakerSlashIcon } from "@phosphor-icons/react/SpeakerSlash";
import { type BrowserTargetId } from "@instrument-org/workspace/client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { cn } from "@/client/lib/utils";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";

/** What a tab or a group shows of what its pages play, in Chromium's order: a floating video, then sound heard, then sound muted. */
export type MediaMark = "muted" | "pictureInPicture" | "playing";

/** Every tab's page that plays sound or floats a video, as main last said. */
export function usePageMedia(): readonly PageMedia[] {
  const { data } = useQuery(
    rpcClient.browser.live.media.experimental_liveOptions(),
  );
  return data ?? [];
}

/** The one mark for what the pages behind `targets` play, or none. */
export function mediaMarkOf(
  media: readonly PageMedia[],
  targets: readonly BrowserTargetId[],
): MediaMark | undefined {
  const playing = media.filter((each) => targets.includes(each.targetId));
  if (playing.some((each) => each.pictureInPicture)) {
    return "pictureInPicture";
  }
  if (playing.some((each) => each.sound === "playing")) {
    return "playing";
  }
  return playing.some((each) => each.sound === "muted") ? "muted" : undefined;
}

/**
 * The pages behind `targets` that make sound, and whether a click on their
 * speaker mutes them (any is heard) or unmutes them (all are muted).
 */
export function soundOf(
  media: readonly PageMedia[],
  targets: readonly BrowserTargetId[],
): { mutes: boolean; targetIds: BrowserTargetId[] } | undefined {
  const sounding = media.filter(
    (each) => each.sound !== null && targets.includes(each.targetId),
  );
  if (sounding.length === 0) {
    return undefined;
  }
  return {
    mutes: sounding.some((each) => each.sound === "playing"),
    targetIds: sounding.map((each) => each.targetId),
  };
}

/** Mutes or unmutes pages for the person, from a speaker they clicked; only they can unmute a page they muted. */
export function useSetPagesMuted() {
  const { mutate } = useMutation(
    rpcClient.browser.setPageSoundMuted.mutationOptions(),
  );
  return (targetIds: readonly BrowserTargetId[], muted: boolean) => {
    mutate({ muted, targetIds: [...targetIds] });
  };
}

/**
 * A page's speaker as a button, as Safari's tab and address field have:
 * a click mutes a page that is heard and unmutes a muted one. Nothing while
 * the page makes no sound.
 */
export function PageSoundButton({
  className,
  iconClassName = "size-3.5",
  targetId,
}: {
  className?: string;
  iconClassName?: string;
  targetId: BrowserTargetId;
}) {
  const sound = soundOf(usePageMedia(), [targetId]);
  const setMuted = useSetPagesMuted();
  if (!sound) {
    return null;
  }
  return (
    <ToolbarTooltip label={sound.mutes ? "Mute Tab" : "Unmute Tab"}>
      <button
        className={cn(
          "grid shrink-0 cursor-default place-items-center rounded-md text-foreground/55 hover:bg-foreground/8 hover:text-foreground",
          className,
        )}
        onClick={(event) => {
          event.stopPropagation();
          setMuted(sound.targetIds, sound.mutes);
        }}
        // A press on a tab picks and drags it; this one is the speaker's.
        onPointerDown={(event) => {
          event.stopPropagation();
        }}
        type="button"
      >
        <MediaMarkIcon
          className={iconClassName}
          mark={sound.mutes ? "playing" : "muted"}
        />
      </button>
    </ToolbarTooltip>
  );
}

/** The mark itself, in the ink around it. */
export function MediaMarkIcon({
  className,
  mark,
}: {
  className?: string;
  mark: MediaMark;
}) {
  const Icon =
    mark === "pictureInPicture"
      ? PictureInPictureIcon
      : mark === "playing"
        ? SpeakerHighIcon
        : SpeakerSlashIcon;
  return (
    <Icon
      aria-label={
        mark === "pictureInPicture"
          ? "Picture in picture"
          : mark === "playing"
            ? "Playing audio"
            : "Audio muted"
      }
      className={className}
      role="img"
    />
  );
}

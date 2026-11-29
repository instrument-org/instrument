import { rpcClient } from "@/client/rpc/client";
import { type PageMedia } from "@/shared/browser";
import { PictureInPictureIcon } from "@phosphor-icons/react/PictureInPicture";
import { SpeakerHighIcon } from "@phosphor-icons/react/SpeakerHigh";
import { SpeakerSlashIcon } from "@phosphor-icons/react/SpeakerSlash";
import { type BrowserTargetId } from "@instrument-org/workspace/client";
import { useQuery } from "@tanstack/react-query";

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
 * The mark itself, in the ink around it. Only a mark: Chromium's tab speaker
 * mutes nothing unless a flag turns that on, and neither does this one.
 */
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

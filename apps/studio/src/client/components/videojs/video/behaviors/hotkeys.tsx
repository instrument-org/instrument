import { Hotkey, useContainer, useHotkey } from "@videojs/react";

import { PlaybackHotkeys } from "./playback-hotkeys";

/** One frame of a 30 fps video, the step YouTube's comma and period take. */
const FRAME_SECONDS = 1 / 30;

export interface VideoHotkeysProps {
  disabled?: boolean | undefined;
}

export function VideoHotkeys({ disabled = false }: VideoHotkeysProps = {}) {
  return (
    <>
      <PlaybackHotkeys disabled={disabled} />
      <Hotkey disabled={disabled} keys="f" action="toggleFullscreen" />
      <Hotkey disabled={disabled} keys="c" action="toggleSubtitles" />
      <Hotkey disabled={disabled} keys="i" action="togglePictureInPicture" />
      <FrameStepHotkeys disabled={disabled} />
    </>
  );
}

/** Comma and period step a frame back and on while the video is paused, as on YouTube. */
function FrameStepHotkeys({ disabled }: { disabled: boolean }) {
  const container = useContainer();
  const stepBy = (frames: number) => {
    const video = container?.querySelector("video");
    if (!video?.paused || !Number.isFinite(video.duration)) {
      return;
    }
    video.currentTime = Math.min(
      video.duration,
      Math.max(0, video.currentTime + frames * FRAME_SECONDS),
    );
  };
  useHotkey({
    disabled,
    keys: ",",
    onActivate: () => {
      stepBy(-1);
    },
  });
  useHotkey({
    disabled,
    keys: ".",
    onActivate: () => {
      stepBy(1);
    },
  });
  return null;
}

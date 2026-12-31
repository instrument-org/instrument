import { AudioSkin } from "@/client/components/videojs/audio/skin";
import { VideoSkin } from "@/client/components/videojs/video/skin";
import { versionOfComputerFileUrl } from "@/client/lib/computer-file-url";
import { focusQuietly } from "@/client/lib/keyboard-home";
import { readUnknownDuration } from "@/client/lib/media-duration";
import { players } from "@/client/lib/media-players";
import { useSiblingCaptions } from "@/client/lib/use-sibling-captions";
import { useStoryboardTrack } from "@/client/lib/use-storyboard-track";
import { useContainer } from "@videojs/react";
import { Audio, AudioPlayer as AudioPlayerRoot } from "@videojs/react/audio";
import { Video, VideoPlayer as VideoPlayerRoot } from "@videojs/react/video";
import {
  type RefObject,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

/** Played this far, a video is being watched, and its timeline previews are made. */
const WATCHED_SECONDS = 10;

/**
 * The file viewer's video player: Video.js over the file's own `<video>`,
 * starting as it opens where the viewer says it may, with the captions
 * file beside the video when there is one. The player's keys answer only
 * while it has the keyboard, so the screen around it keeps its own; where it
 * `takesKeyboard`, it has it from the moment it opens (`PlayerKeyboard`).
 *
 * It starts at `startAt` where the surface names a moment, as a reply's
 * card pressed at one does, and goes there again when a later ask names
 * another. A `src` that is the same file renamed or moved goes on from where
 * it was (`usePlaceKept`).
 *
 * Its timeline previews are asked for once the pointer is on the player or
 * it has played a while, never as it opens, so a video glanced at costs
 * nothing and playback never waits on them.
 *
 * Loaded on its own, the first time a video or a sound is opened.
 */
export function VideoPlayer({
  autoPlay,
  hostPath,
  onError,
  src,
  startAt,
  takesKeyboard = true,
}: {
  autoPlay: boolean;
  hostPath: string;
  onError: () => void;
  src: string;
  /** The moment in seconds it starts at; the start where left out. */
  startAt?: number;
  /** Whether the player takes the keyboard from the screen around it (`PlayerKeyboard`). */
  takesKeyboard?: boolean;
}) {
  const captions = useSiblingCaptions(hostPath);
  const [wantsPreviews, setWantsPreviews] = useState(false);
  const storyboard = useStoryboardTrack(hostPath, wantsPreviews);
  const mediaRef = usePlayerSession<HTMLVideoElement>(autoPlay);
  const place = usePlaceKept(src, mediaRef);
  // Once its length is known: a recording that names none is read to its
  // end first and goes back to the start (`readUnknownDuration`).
  const goToStart = (media: HTMLVideoElement) => {
    if (startAt !== undefined && Number.isFinite(media.duration)) {
      media.currentTime = Math.min(startAt, media.duration);
    }
  };
  const onMetadata = (media: HTMLVideoElement) => {
    if (!place.goOn(media)) {
      readUnknownDuration(media);
      goToStart(media);
    }
  };
  const goToStartNow = useEffectEvent(() => {
    const media = mediaRef.current;
    if (media && media.readyState >= HTMLMediaElement.HAVE_METADATA) {
      goToStart(media);
    }
  });
  useEffect(() => {
    goToStartNow();
  }, [startAt]);
  return (
    <VideoPlayerRoot>
      <VideoSkin
        className="size-full"
        onPointerMove={
          wantsPreviews
            ? undefined
            : () => {
                setWantsPreviews(true);
              }
        }
      >
        <Video
          mediaRef={mediaRef}
          onError={onError}
          onLoadedMetadata={(event) => {
            onMetadataOnce(event.currentTarget, onMetadata);
          }}
          onPlay={pauseOtherPlayers}
          onTimeUpdate={
            wantsPreviews
              ? undefined
              : (event) => {
                  const media = event.currentTarget;
                  if (!media.seeking && media.currentTime >= WATCHED_SECONDS) {
                    setWantsPreviews(true);
                  }
                }
          }
          playsInline
          ref={(media) => {
            whenLoadedBeforeMount(media, onMetadata);
          }}
          src={place.src}
        >
          {captions ? (
            <track
              default
              key={captions.url}
              kind="captions"
              label={captions.label}
              src={captions.url}
            />
          ) : null}
          {storyboard ? (
            <track
              default
              key={storyboard}
              kind="metadata"
              label="thumbnails"
              src={storyboard}
            />
          ) : null}
        </Video>
        <PlayerKeyboard takes={takesKeyboard} />
      </VideoSkin>
    </VideoPlayerRoot>
  );
}

/**
 * The file viewer's sound player: the file's name over a timeline, skip and
 * speed controls, starting as it opens where the viewer says it may play
 * sound and waiting for a press otherwise. `compact` drops the name, for a
 * pane that shows it already.
 */
export function AudioPlayer({
  autoPlay,
  compact = false,
  name,
  onError,
  src,
  takesKeyboard = true,
}: {
  autoPlay: boolean;
  compact?: boolean;
  name: string;
  onError: () => void;
  src: string;
  /** Whether the player takes the keyboard from the screen around it (`PlayerKeyboard`). */
  takesKeyboard?: boolean;
}) {
  const mediaRef = usePlayerSession<HTMLAudioElement>(autoPlay);
  const place = usePlaceKept(src, mediaRef);
  const onMetadata = (media: HTMLAudioElement) => {
    if (!place.goOn(media)) {
      readUnknownDuration(media);
    }
  };
  return (
    <AudioPlayerRoot>
      <AudioSkin compact={compact} name={name}>
        <Audio
          mediaRef={mediaRef}
          onError={onError}
          onLoadedMetadata={(event) => {
            onMetadataOnce(event.currentTarget, onMetadata);
          }}
          onPlay={pauseOtherPlayers}
          ref={(media) => {
            whenLoadedBeforeMount(media, onMetadata);
          }}
          src={place.src}
        />
        <PlayerKeyboard takes={takesKeyboard} />
      </AudioSkin>
    </AudioPlayerRoot>
  );
}

/**
 * A player's hold on its element, for as long as it is mounted, and the one
 * place it starts playing. The element is rendered without `autoplay`: React
 * builds elements while it renders and throws some renders away, and an
 * `autoplay` element it built and never mounted plays on its own, with sound,
 * where nothing can reach it. Started here instead, from the effect, it plays
 * only once it is on the page.
 *
 * Taken off the page, the element is paused and emptied of its source, so
 * nothing that still holds it can make it sound again. One kept on the page
 * out of sight (a tab behind) stays as it is, and so does one React mounts
 * twice in development, which is still on the page when the first mount is
 * cleaned up.
 */
function usePlayerSession<T extends HTMLMediaElement>(autoPlay: boolean) {
  const mediaRef = useRef<T | null>(null);
  const startSession = useEffectEvent(() => {
    const media = mediaRef.current;
    if (!media) {
      return;
    }
    players.add(media);
    // Started on mount and again whenever it can play until it does: a load
    // that lands after mount (its address updated to the file's version)
    // interrupts the first play().
    const start = () => {
      if (media.isConnected && media.paused) {
        media.play().catch(() => undefined);
      }
    };
    const started = () => {
      media.removeEventListener("canplay", start);
      media.removeEventListener("playing", started);
    };
    if (autoPlay) {
      media.addEventListener("canplay", start);
      media.addEventListener("playing", started);
      start();
    }
    return () => {
      started();
      players.delete(media);
      if (media.isConnected) {
        return;
      }
      media.pause();
      media.removeAttribute("src");
      media.load();
    };
  });
  // Decided once, as the player opens.
  useEffect(() => startSession(), []);
  return mediaRef;
}

/**
 * Keeps a player where it is, playing or paused, as its file is renamed or
 * moved: the new address loads the file over again from its start. It is the
 * same file while its version is, or while the address has none yet, before
 * the watch on its new path first answers. One written over starts again.
 *
 * `src` is what the element plays, a render behind the address it is given, so
 * that the element is read before the new address empties it.
 */
function usePlaceKept<T extends HTMLMediaElement>(
  address: string,
  mediaRef: RefObject<null | T>,
) {
  const [src, setSrc] = useState(address);
  const version = useRef(versionOfComputerFileUrl(address));
  const left = useRef<null | { at: number; plays: boolean; rate: number }>(
    null,
  );
  const changeTo = useEffectEvent((next: string) => {
    if (next === src) {
      return;
    }
    const media = mediaRef.current;
    const nextVersion = versionOfComputerFileUrl(next);
    if (
      version.current === "" ||
      (nextVersion !== "" && nextVersion !== version.current)
    ) {
      left.current = null;
    } else if (
      // Not where the last address left it when this one has yet to go there.
      media &&
      metadataRead.get(media) === media.currentSrc &&
      Number.isFinite(media.duration)
    ) {
      left.current = {
        at: media.currentTime,
        plays: !media.paused,
        rate: media.playbackRate,
      };
    }
    version.current = nextVersion || version.current;
    setSrc(next);
  });
  useLayoutEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- the element is read before it is given the address, which empties it
    changeTo(address);
  }, [address]);
  return {
    /** Goes to where the player was, once a new address has loaded; false when it starts afresh. */
    goOn: (media: T) => {
      const place = left.current;
      if (!place) {
        return false;
      }
      media.playbackRate = place.rate;
      if (Number.isFinite(media.duration)) {
        media.currentTime = Math.min(place.at, media.duration);
      } else {
        readUnknownDuration(media, place.at);
      }
      if (place.plays) {
        media.play().catch(() => undefined);
      }
      return true;
    },
    src,
  };
}

/**
 * Where a player's keys come from. One that `takes` the keyboard has it
 * whenever it lands on the screen around the player, so its keys answer
 * without a click, as a video opened on its own does on YouTube: as the
 * player opens with the keyboard on something around it (its file's place,
 * a Quick Look panel), and each time the keyboard comes back to the
 * viewer's home (`data-keyboard-home`, a tab come back to). One that does
 * not, in a folder's preview beside the rows whose arrows walk the folder,
 * gives the keyboard back to where it was when it is pressed, so a click on
 * the player never turns the arrows into its own; Tab still reaches it.
 */
function PlayerKeyboard({ takes }: { takes: boolean }) {
  const container = useContainer();
  useEffect(() => {
    if (!container) {
      return;
    }
    return takes
      ? takeKeyboardFromAround(container)
      : giveKeyboardBackOnPress(container);
  }, [container, takes]);
  return null;
}

function takeKeyboardFromAround(player: HTMLElement) {
  const held = document.activeElement;
  if (held !== player && held !== document.body && held?.contains(player)) {
    focusQuietly(player);
  }
  const home = player.parentElement?.closest<HTMLElement>(
    "[data-keyboard-home]",
  );
  if (!home) {
    return;
  }
  const onFocus = (event: FocusEvent) => {
    if (event.target === home) {
      focusQuietly(player);
    }
  };
  home.addEventListener("focus", onFocus);
  return () => {
    home.removeEventListener("focus", onFocus);
  };
}

function giveKeyboardBackOnPress(player: HTMLElement) {
  const controller = new AbortController();
  const { signal } = controller;
  // From the press until its click has landed: the player takes the
  // keyboard as the press lets go.
  let isPressed = false;
  player.addEventListener(
    "pointerdown",
    () => {
      isPressed = true;
      const release = () => {
        // oxlint-disable-next-line studio/no-loose-timers -- the player takes the keyboard in its own handler of the release, after this one
        setTimeout(() => {
          isPressed = false;
        });
      };
      for (const type of ["pointerup", "pointercancel"]) {
        window.addEventListener(type, release, {
          capture: true,
          once: true,
          signal,
        });
      }
    },
    { capture: true, signal },
  );
  player.addEventListener(
    "focusin",
    (event) => {
      const { relatedTarget, target } = event;
      // A menu the press opened, such as the speeds, is worked from its keys.
      if (
        !isPressed ||
        !(target instanceof HTMLElement) ||
        target.closest('[role="menu"]')
      ) {
        return;
      }
      if (
        relatedTarget instanceof HTMLElement &&
        relatedTarget.isConnected &&
        !player.contains(relatedTarget)
      ) {
        relatedTarget.focus({ preventScroll: true });
      } else {
        target.blur();
      }
    },
    { signal },
  );
  return () => {
    controller.abort();
  };
}

/** One player sounds at a time: the one that starts pauses the rest. */
function pauseOtherPlayers(event: { currentTarget: HTMLMediaElement }) {
  for (const other of players) {
    if (other !== event.currentTarget && !other.paused) {
      other.pause();
    }
  }
}

/** The source each element's metadata was last handled for, once per source. */
const metadataRead = new WeakMap<HTMLMediaElement, string>();

function onMetadataOnce<T extends HTMLMediaElement>(
  media: T,
  onMetadata: (media: T) => void,
) {
  if (metadataRead.get(media) === media.currentSrc) {
    return;
  }
  metadataRead.set(media, media.currentSrc);
  onMetadata(media);
}

/**
 * Runs what `loadedmetadata` would have, for an element whose metadata
 * arrived before it was on the page. The element loads from the moment React
 * creates it, and a render held up (the player's own code still loading,
 * the first time a video is opened) commits it after the event has fired,
 * which React drops for an element it has not mounted yet.
 */
function whenLoadedBeforeMount<T extends HTMLMediaElement>(
  media: T | null,
  onMetadata: (media: T) => void,
) {
  if (media && media.readyState >= HTMLMediaElement.HAVE_METADATA) {
    onMetadataOnce(media, onMetadata);
  }
}

import {
  PAGE_PLAYER_CHANNEL,
  PAGE_PLAYER_CONTROL_CHANNEL,
  PAGE_PLAYER_SOUND_CHANNEL,
  type PagePlayer,
  type PagePlayerAction,
} from "@/shared/browser-guest-channels";
import { contextBridge, ipcRenderer } from "electron";

/** The longest sound taken for a chime rather than something to pause, as Chromium's media controls have it. */
const CHIME_SECONDS = 5;

/** How often a frame that plays reads its song again: no event says a page changed it. */
const READ_EVERY_MS = 1000;

/** How long a site's own play or pause is given before the player itself is told. */
const SITE_ANSWER_MS = 400;

/** How long Previous and Next outlast a song, since a site takes them away and gives them back as it changes songs. */
const ACTIONS_LINGER_MS = 1500;

/** How long a change is given to settle: a site ending one song and starting another says several at once. */
const SETTLE_MS = 100;

const PLAYER_EVENTS = [
  "durationchange",
  "emptied",
  "ended",
  "pause",
  "play",
  "playing",
  "volumechange",
] as const;

/**
 * Tells main what a frame plays (its song, and whether it can go back or on)
 * and does what the window's controls ask of it. The song is what the page
 * gives the browser (`navigator.mediaSession`), read from this world; the
 * player is the page's own element. One that is in no document is not heard
 * here, so such a page is known by the sound main says it makes, and worked
 * only through the actions the site gives the browser.
 */
export function reportPlayer() {
  if (!/^https?:$/.test(location.protocol)) {
    return;
  }
  /** The elements heard so far, the latest started last. */
  const heard = new Set<HTMLMediaElement>();
  let actions: readonly string[] = [];
  /** When the site took an action away, by `performance.now()`. */
  const takenAt = new Map<string, number>();
  let runAction: ((action: string) => void) | undefined;
  let isAudible = false;
  let told = "null";
  let reading: ReturnType<typeof setInterval> | undefined;

  const isPlaying = (element: HTMLMediaElement) =>
    !element.paused && !element.ended;
  /** The element that plays, else the one that last did. */
  const player = () => {
    const all = [...heard];
    return all.findLast(isPlaying) ?? all.at(-1);
  };

  const offers = (action: PagePlayerAction) =>
    actions.includes(action) ||
    performance.now() - (takenAt.get(action) ?? -Infinity) < ACTIONS_LINGER_MS;

  const read = (): null | PagePlayer => {
    const { metadata, playbackState } = navigator.mediaSession;
    const element = player();
    const isSong =
      metadata !== null ||
      (element !== undefined && element.duration > CHIME_SECONDS);
    if (!isSong || (element === undefined && !actions.includes("pause"))) {
      return null;
    }
    return {
      artist: metadata?.artist ?? "",
      artwork: artworkOf(metadata),
      canGoBack: offers("previoustrack"),
      canGoOn: offers("nexttrack"),
      isPlaying: element
        ? isPlaying(element)
        : playbackState === "none"
          ? isAudible
          : playbackState === "playing",
      title: metadata?.title ?? "",
    };
  };

  const tell = () => {
    const now = read();
    const words = JSON.stringify(now);
    if (words !== told) {
      told = words;
      ipcRenderer.send(PAGE_PLAYER_CHANNEL, now);
    }
    if (now?.isPlaying) {
      reading ??= setInterval(tell, READ_EVERY_MS);
    } else {
      clearInterval(reading);
      reading = undefined;
    }
  };

  let settling: ReturnType<typeof setTimeout> | undefined;
  const tellSoon = () => {
    settling ??= setTimeout(() => {
      settling = undefined;
      tell();
    }, SETTLE_MS);
  };

  const onPlayerEvent = (event: Event) => {
    const element = event.target;
    if (!(element instanceof HTMLMediaElement)) {
      return;
    }
    // A call's stream is not something to pause.
    if (
      isPlaying(element) &&
      !element.muted &&
      element.volume > 0 &&
      element.srcObject === null &&
      (event.type !== "durationchange" || !heard.has(element))
    ) {
      heard.delete(element);
      heard.add(element);
    }
    if (heard.has(element)) {
      tellSoon();
      for (const each of heard) {
        if (each !== element && !each.isConnected && each.paused) {
          heard.delete(each);
        }
      }
    }
  };
  for (const name of PLAYER_EVENTS) {
    document.addEventListener(name, onPlayerEvent, { capture: true });
  }

  ipcRenderer.on(PAGE_PLAYER_SOUND_CHANNEL, (_event, audible: unknown) => {
    isAudible = audible === true;
    tellSoon();
  });
  ipcRenderer.on(PAGE_PLAYER_CONTROL_CHANNEL, (_event, asked: unknown) => {
    // Cast: main sends only these (`controlPlayer`).
    const action = asked as PagePlayerAction;
    const element = player();
    if (actions.includes(action)) {
      runAction?.(action);
    }
    setTimeout(
      () => {
        if (element && action === "pause" && isPlaying(element)) {
          element.pause();
        } else if (element && action === "play" && !isPlaying(element)) {
          // A page may refuse, and then its controls still say paused.
          element.play().catch(() => undefined);
        }
        tell();
      },
      actions.includes(action) ? SITE_ANSWER_MS : 0,
    );
  });

  try {
    contextBridge.executeInMainWorld({
      args: [
        (names: string) => {
          const given = names.split(",");
          for (const action of actions) {
            if (!given.includes(action)) {
              takenAt.set(action, performance.now());
            }
          }
          if (given.length < actions.length) {
            setTimeout(tell, ACTIONS_LINGER_MS);
          }
          actions = given;
          tellSoon();
        },
        (run: (action: string) => void) => {
          runAction = run;
        },
      ],
      func: keepActionsInPage,
    });
  } catch {
    // A page with no main world to run in has no actions either.
  }
}

/**
 * Runs in the page's world, before its first script: keeps the actions the
 * site gives the browser, which nothing can read back once given.
 */
function keepActionsInPage(
  report: (names: string) => void,
  take: (run: (action: string) => void) => void,
) {
  if (typeof MediaSession !== "function") {
    return;
  }
  const handlers = new Map<MediaSessionAction, MediaSessionActionHandler>();
  const proto = MediaSession.prototype;
  // oxlint-disable-next-line typescript/unbound-method -- kept to call on the page's session with `.call`, past the wrapper
  const native = proto.setActionHandler;
  proto.setActionHandler = function setActionHandler(
    this: MediaSession,
    action,
    handler,
  ) {
    native.call(this, action, handler);
    if (handler) {
      handlers.set(action, handler);
    } else {
      handlers.delete(action);
    }
    report([...handlers.keys()].join(","));
  };
  take((action) => {
    for (const [name, handler] of handlers) {
      if (name === action) {
        handler({ action: name });
      }
    }
  });
}

/** The song's picture nearest a small square's pixels: the smallest of 96 or more, else the largest. */
function artworkOf(metadata: MediaMetadata | null): string | undefined {
  const pictures = (metadata?.artwork ?? [])
    .filter(({ src }) => /^https?:/i.test(src))
    .map(({ sizes, src }) => ({
      size: Number.parseInt(sizes ?? "", 10) || 0,
      src,
    }))
    .toSorted((a, b) => a.size - b.size);
  return (pictures.find(({ size }) => size >= 96) ?? pictures.at(-1))?.src;
}

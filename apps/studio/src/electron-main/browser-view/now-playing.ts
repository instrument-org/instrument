import { publisher } from "@/electron-main/rpc/publisher";
import { type NowPlaying } from "@/shared/browser";
import {
  PAGE_PLAYER_CHANNEL,
  PAGE_PLAYER_CONTROL_CHANNEL,
  PAGE_PLAYER_SOUND_CHANNEL,
  type PagePlayer,
  type PagePlayerAction,
} from "@/shared/browser-guest-channels";
import { type BrowserTargetId } from "@instrument-org/workspace/schemas";
import { ipcMain, type WebContents, webFrameMain } from "electron";

import { type GuestRecord, guests } from "./guest-registry";
import { log } from "./log";

/**
 * How long a page may stop between songs and still be the same listening,
 * which neither takes the card from a page that started later nor brings back
 * a card the person closed.
 */
export const BETWEEN_SONGS_MS = 5000;

/** The longest title or artist kept of what a page names. */
const WORDS_MOST = 300;

interface PagePlaying {
  /** The person closed its card, until the page starts playing again. */
  closed: boolean;
  /** What each frame last said it plays, by its frame tree node id, the latest to speak last. */
  frames: Map<number, PagePlayer>;
  /** It stopped while out of sight, so its card stays to start it again. */
  pausedAway: boolean;
  /** When a person could first hear this listening, by `Date.now()`, or 0 while none could. */
  startedAt: number;
  /** When it last stopped, by `Date.now()`, or 0 while it plays. */
  stoppedAt: number;
}

const pages = new Map<number, PagePlaying>();

let told = "null";

/** Tells the windows the card changed, when it did. Cheap to call on any event that might change it. */
function nowPlayingChanged() {
  const now = JSON.stringify(readNowPlaying());
  if (now !== told) {
    told = now;
    publisher.publish("browser.now-playing-changed", null);
  }
}

/** The page whose sound started last, of those out of sight that play or were paused there. */
export function readNowPlaying(): NowPlaying | null {
  const candidates = [...pages].flatMap(([id, page]) => {
    const record = guests.get(id);
    const entry = record?.entry;
    if (!entry || entry.shown || record.contents.isDestroyed()) {
      return [];
    }
    const player = playerOf(page, record.contents)?.player;
    if (
      !player ||
      page.closed ||
      page.startedAt === 0 ||
      !(player.isPlaying || page.pausedAway)
    ) {
      return [];
    }
    return [{ page, player, record, targetId: entry.targetId }];
  });
  const latest = candidates.toSorted(
    (a, b) => b.page.startedAt - a.page.startedAt,
  )[0];
  if (!latest) {
    return null;
  }
  const { player, record, targetId } = latest;
  return {
    artist: player.artist,
    artwork: player.artwork,
    canGoBack: player.canGoBack,
    canGoOn: player.canGoOn,
    isPlaying: player.isPlaying,
    targetId,
    title: player.title || record.contents.getTitle(),
    url: record.contents.getURL(),
  };
}

/**
 * The frame the card speaks for: the latest that plays, else the latest to
 * speak. A frame the page removed says nothing as it goes, so only those
 * still in the page count.
 */
function playerOf(page: PagePlaying, contents: WebContents) {
  const frames = new Map(
    framesOf(contents).map((frame) => [frame.frameTreeNodeId, frame]),
  );
  const all = [...page.frames].flatMap(([id, player]) => {
    const frame = frames.get(id);
    return frame ? [{ frame, player }] : [];
  });
  return all.findLast(({ player }) => player.isPlaying) ?? all.at(-1);
}

/** The frames in a page, none once its process has crashed: reading them would throw. */
function framesOf({ mainFrame }: WebContents) {
  return mainFrame.isDestroyed() ? [] : mainFrame.framesInSubtree;
}

/** Notes whether the page plays where a person can hear it, after anything that may change that. */
function follow(record: GuestRecord) {
  const page = pages.get(record.id);
  if (!page || record.contents.isDestroyed()) {
    return;
  }
  const now = Date.now();
  if (playerOf(page, record.contents)?.player.isPlaying) {
    if (page.stoppedAt > 0) {
      if (now - page.stoppedAt > BETWEEN_SONGS_MS) {
        page.startedAt = 0;
        page.closed = false;
      }
      page.stoppedAt = 0;
      page.pausedAway = false;
    }
    if (page.startedAt === 0 && !record.contents.isAudioMuted()) {
      page.startedAt = now;
      publisher.publish("sound.started", null);
    }
  } else if (page.stoppedAt === 0) {
    page.stoppedAt = now;
    page.pausedAway = record.entry?.shown !== true;
  }
  nowPlayingChanged();
}

/** A slot shows the page or stopped showing it. One paused before the person left it has no card. */
export function pageShownChanged(contents: WebContents, shown: boolean) {
  const page = pages.get(contents.id);
  if (page && shown) {
    page.pausedAway = false;
  }
  nowPlayingChanged();
}

/** Follows one contents' documents and sound for what its frames play. */
export function watchPlayer(record: GuestRecord) {
  const { contents, id } = record;
  contents.on("audio-state-changed", ({ audible }) => {
    for (const frame of framesOf(contents)) {
      frame.send(PAGE_PLAYER_SOUND_CHANNEL, audible);
    }
    // The sound stopping is the only word of a player whose frame is removed.
    follow(record);
  });
  contents.on("did-navigate", () => {
    pages.delete(id);
    nowPlayingChanged();
  });
  contents.on(
    "did-frame-navigate",
    (_event, _url, _code, _status, isMainFrame, processId, routingId) => {
      const frame = webFrameMain.fromId(processId, routingId);
      if (
        !isMainFrame &&
        frame &&
        pages.get(id)?.frames.delete(frame.frameTreeNodeId)
      ) {
        follow(record);
      }
    },
  );
  contents.once("destroyed", () => {
    pages.delete(id);
    nowPlayingChanged();
  });
}

/** Takes what each frame of a tab's page says it plays, from its preload. */
export function listenForPlayers() {
  // A page that plays muted is nothing to control until it is unmuted.
  publisher.subscribe("browser.media-changed", () => {
    for (const id of pages.keys()) {
      const record = guests.get(id);
      if (record) {
        follow(record);
      }
    }
  });
  ipcMain.on(PAGE_PLAYER_CHANNEL, (event, said: unknown) => {
    const record = guests.get(event.sender.id);
    const frame = event.senderFrame?.frameTreeNodeId;
    if (!record || frame === undefined) {
      return;
    }
    // Cast: only the guest's preload sends on this channel (`reportPlayer`).
    const player = said as null | PagePlayer;
    let page = pages.get(record.id);
    if (!page) {
      if (!player) {
        return;
      }
      page = {
        closed: false,
        frames: new Map(),
        pausedAway: false,
        startedAt: 0,
        stoppedAt: 0,
      };
      pages.set(record.id, page);
    }
    page.frames.delete(frame);
    if (player) {
      page.frames.set(frame, {
        ...player,
        artist: player.artist.slice(0, WORDS_MOST),
        title: player.title.slice(0, WORDS_MOST),
      });
    }
    follow(record);
  });
}

function pageOf(targetId: BrowserTargetId) {
  for (const [id, page] of pages) {
    const record = guests.get(id);
    if (
      record?.entry?.targetId === targetId &&
      !record.contents.isDestroyed()
    ) {
      return { page, record };
    }
  }
  return undefined;
}

/** A press on the card: the frame that plays does it. */
export function controlPlayer(
  targetId: BrowserTargetId,
  action: PagePlayerAction,
) {
  const found = pageOf(targetId);
  const playing = found && playerOf(found.page, found.record.contents);
  if (!playing) {
    return;
  }
  log.info(`now playing ${action} guest=${found.record.id}`);
  playing.frame.send(PAGE_PLAYER_CONTROL_CHANNEL, action);
}

/** The card's X: it goes until the page starts playing again, and the page plays on. */
export function closeNowPlaying(targetId: BrowserTargetId) {
  const found = pageOf(targetId);
  if (found) {
    found.page.closed = true;
    nowPlayingChanged();
  }
}

import { type WebContents } from "electron";

import { getMutedTabsStore } from "@/electron-main/stores/workspace/muted-tabs";
import { type BrowserTargetId } from "@instrument-org/workspace/schemas";
import {
  type TabSound,
  type TabSoundNews,
} from "@instrument-org/workspace/workspace-host-protocol";

import { isSoundMarked, pageMediaChanged } from "./page-media";

/**
 * Who last set whether a tab's page is muted. "app" is every guest's start
 * and what a person's use of the page sets (heard); "agent" is
 * `agent-browser mute`/`unmute`; "person" is a click on a speaker.
 */
type SetBy = "agent" | "app" | "person";

/**
 * How long after an agent's command sound that starts muted is taken as that
 * command's doing, for its result to say so.
 */
const AGENT_STARTED_SOUND_MS = 10_000;

interface SoundRecord {
  /** The person opened the page, which is out of sight: it may play sound once a slot shows it. */
  isHeardOnceShown: boolean;
  /** When an agent last sent the page a command, by `Date.now()`. */
  agentAt: number;
  /** What the agent driving the page has not been told yet, oldest first. */
  news: TabSoundNews[];
  setBy: SetBy;
  targetId: BrowserTargetId;
}

/** The most tabs remembered as muted by the person, the one muted longest ago going first. */
const MUTED_TABS_MOST = 200;

/** How long a tab the person went back to has for its guest to come up and be heard. */
const RETURN_MS = 30_000;

/** When the person went back to each tab whose guest has yet to come up, by `Date.now()`. */
const returnedAt = new Map<BrowserTargetId, number>();

/** The sound of each page moving to another window, for the guest it has there. */
const carried = new Map<
  BrowserTargetId,
  { at: number; muted: boolean; record: SoundRecord }
>();

const records = new Map<number, SoundRecord>();

/**
 * Sets a new guest's sound and follows it. It starts muted: an agent drives a
 * page, often while nobody is looking, and its CDP clicks count as the user
 * gesture a page needs to start sound, so a page plays aloud only once a
 * person uses it, opens it from the window or goes back to its tab, a window
 * comes up with its tab, or an agent unmutes it on purpose. A tab the person
 * muted is still muted by them, and one that moved from another window sounds
 * as it did there.
 */
export function startSound(contents: WebContents, targetId: BrowserTargetId) {
  const isMutedByPerson = getMutedTabsStore().get("targets").includes(targetId);
  const isReturning =
    Date.now() - (returnedAt.get(targetId) ?? -Infinity) < RETURN_MS;
  returnedAt.delete(targetId);
  const moved = carried.get(targetId);
  carried.delete(targetId);
  const from =
    moved !== undefined && Date.now() - moved.at < RETURN_MS
      ? moved
      : undefined;
  const record: SoundRecord = from?.record ?? {
    agentAt: 0,
    isHeardOnceShown: false,
    news: [],
    setBy: isMutedByPerson ? "person" : "app",
    targetId,
  };
  records.set(contents.id, record);
  contents.setAudioMuted(
    isMutedByPerson || (!isReturning && (from?.muted ?? true)),
  );
  contents.on("audio-state-changed", ({ audible }) => {
    if (
      audible &&
      contents.isAudioMuted() &&
      record.setBy !== "person" &&
      Date.now() - record.agentAt < AGENT_STARTED_SOUND_MS
    ) {
      tell(record, "startedMuted");
    }
  });
  contents.once("destroyed", () => {
    records.delete(contents.id);
  });
}

/**
 * The person went back to a tab whose guest is gone, after a restart, a crash
 * or a discard, or a window came up with the tab at launch: the guest that
 * comes up for it may play sound from its start.
 */
export function hearOnReturn(targetId: BrowserTargetId) {
  returnedAt.set(targetId, Date.now());
}

/** Keeps a page's sound for the guest that takes its place in another window. */
export function carrySound(contents: WebContents, targetId: BrowserTargetId) {
  const record = records.get(contents.id);
  if (record) {
    carried.set(targetId, {
      at: Date.now(),
      muted: contents.isAudioMuted(),
      record,
    });
  }
}

/**
 * A page the person opened: it plays sound at once where a slot shows it, and
 * otherwise from the first time one does, as Chromium holds back the media of
 * a tab nobody has looked at yet.
 */
export function allowSoundOnceShown(contents: WebContents, isShown: boolean) {
  const record = records.get(contents.id);
  if (isShown || !record) {
    allowSoundForPerson(contents);
  } else {
    record.isHeardOnceShown = true;
  }
}

/** A slot shows the page. */
export function soundShown(contents: WebContents) {
  const record = records.get(contents.id);
  if (record?.isHeardOnceShown) {
    record.isHeardOnceShown = false;
    allowSoundForPerson(contents);
  }
}

/**
 * An agent's command reached the page: a silent page whose sound only the
 * app allowed is muted again, so a person's click days ago never lets an
 * agent's work play aloud. Sound already playing is left alone, as is a
 * page an agent or a person unmuted on purpose.
 */
export function agentArrives(contents: WebContents) {
  const record = records.get(contents.id);
  if (!record) {
    return;
  }
  record.agentAt = Date.now();
  if (
    record.setBy === "app" &&
    !contents.isAudioMuted() &&
    !isSoundMarked(contents.id)
  ) {
    contents.setAudioMuted(true);
    pageMediaChanged();
  }
}

/**
 * A person's click, tap or key press in the page, or a page they opened
 * from the window: it plays sound from then on, unless they muted it.
 */
export function allowSoundForPerson(contents: WebContents) {
  const record = records.get(contents.id);
  if (!contents.isAudioMuted() || record?.setBy === "person") {
    return;
  }
  contents.setAudioMuted(false);
  if (record) {
    record.setBy = "app";
  }
  pageMediaChanged();
}

/** A person's click on a speaker. Only they can unmute a page they muted. */
export function setMutedByPerson(contents: WebContents, muted: boolean) {
  const record = records.get(contents.id);
  if (contents.isAudioMuted() === muted && record?.setBy === "person") {
    return;
  }
  const wasMutedByPerson =
    record?.setBy === "person" && contents.isAudioMuted();
  contents.setAudioMuted(muted);
  if (record) {
    record.setBy = "person";
    rememberMuted(record.targetId, muted);
    if (muted) {
      tell(record, "mutedByPerson");
    } else if (wasMutedByPerson) {
      tell(record, "unmutedByPerson");
    }
  }
  pageMediaChanged();
}

/** Keeps whether the person muted a tab, for the next guest it has, on this launch or a later one. */
function rememberMuted(targetId: BrowserTargetId, muted: boolean) {
  const store = getMutedTabsStore();
  const targets = store.get("targets");
  if (!muted && !targets.includes(targetId)) {
    return;
  }
  const others = targets.filter((each) => each !== targetId);
  store.set(
    "targets",
    muted ? [...others, targetId].slice(-MUTED_TABS_MOST) : others,
  );
}

/** A tab the person muted is muted under another target too. */
export function copyMuted(from: BrowserTargetId, to: BrowserTargetId) {
  if (getMutedTabsStore().get("targets").includes(from)) {
    rememberMuted(to, true);
  }
}

/** A tab that is not coming back. */
export function forgetMuted(targetId: BrowserTargetId) {
  rememberMuted(targetId, false);
}

/**
 * `agent-browser mute` or `unmute`. A page the person muted stays theirs:
 * muting it changes nothing, and unmuting it is refused.
 */
export function setMutedByAgent(
  contents: WebContents,
  muted: boolean,
): TabSound {
  const record = records.get(contents.id);
  if (contents.isAudioMuted() && record?.setBy === "person") {
    const state = soundState(contents);
    return muted ? { state } : { refused: true, state };
  }
  contents.setAudioMuted(muted);
  if (record) {
    record.setBy = "agent";
    record.agentAt = Date.now();
  }
  pageMediaChanged();
  return { state: soundState(contents) };
}

/** The page's sound as the agent is told it. */
export function soundState(contents: WebContents): TabSound["state"] {
  const muted = contents.isAudioMuted();
  if (muted && records.get(contents.id)?.setBy === "person") {
    return "mutedByPerson";
  }
  if (!isSoundMarked(contents.id)) {
    return "silent";
  }
  return muted ? "muted" : "playing";
}

/** Whether the agent has something of the page's sound to be told. */
export function hasSoundNews(contents: WebContents) {
  return (records.get(contents.id)?.news.length ?? 0) > 0;
}

/** What the agent has not been told of the page's sound yet, once. */
export function takeSoundNews(contents: WebContents): TabSoundNews[] {
  const record = records.get(contents.id);
  if (!record || record.news.length === 0) {
    return [];
  }
  const news = record.news;
  record.news = [];
  return news;
}

/** Keeps one piece of news of each kind, a person's later choice replacing their earlier one. */
function tell(record: SoundRecord, news: TabSoundNews) {
  const replaced: TabSoundNews[] =
    news === "mutedByPerson"
      ? ["unmutedByPerson", "mutedByPerson"]
      : news === "unmutedByPerson"
        ? ["mutedByPerson", "unmutedByPerson"]
        : [news];
  record.news = [
    ...record.news.filter((each) => !replaced.includes(each)),
    news,
  ];
}

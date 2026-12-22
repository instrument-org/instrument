import { type WebContents } from "electron";

import {
  type TabSound,
  type TabSoundNews,
} from "@instrument-org/workspace/workspace-host-protocol";

import { isSoundMarked, pageMediaChanged } from "./page-media";

/**
 * Who last set whether a tab's page is muted. "app" is every guest's start
 * (muted) and what a person's use of the page sets (heard); "agent" is
 * `agent-browser mute`/`unmute`; "person" is a click on a speaker.
 */
type SetBy = "agent" | "app" | "person";

/**
 * How long after an agent's command sound that starts muted is taken as that
 * command's doing, for its result to say so.
 */
const AGENT_STARTED_SOUND_MS = 10_000;

interface SoundRecord {
  /** When an agent last sent the page a command, by `Date.now()`. */
  agentAt: number;
  /** What the agent driving the page has not been told yet, oldest first. */
  news: TabSoundNews[];
  setBy: SetBy;
}

const records = new Map<number, SoundRecord>();

/**
 * Starts a guest muted and follows its sound. An agent drives a page, often
 * while nobody is looking, and its CDP clicks count as the user gesture a
 * page needs to start sound, so a page plays aloud only once a person uses
 * it, opens it from the window, or an agent unmutes it on purpose.
 */
export function startMuted(contents: WebContents) {
  const record: SoundRecord = { agentAt: 0, news: [], setBy: "app" };
  records.set(contents.id, record);
  contents.setAudioMuted(true);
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
    if (muted) {
      tell(record, "mutedByPerson");
    } else if (wasMutedByPerson) {
      tell(record, "unmutedByPerson");
    }
  }
  pageMediaChanged();
}

/**
 * `agent-browser mute` or `unmute`. Muting always works; unmuting a page
 * the person muted is refused.
 */
export function setMutedByAgent(
  contents: WebContents,
  muted: boolean,
): TabSound {
  const record = records.get(contents.id);
  if (!muted && contents.isAudioMuted() && record?.setBy === "person") {
    return { refused: true, state: soundState(contents) };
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

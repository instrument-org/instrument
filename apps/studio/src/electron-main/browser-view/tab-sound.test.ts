import { EventEmitter } from "node:events";
import {
  browserTargetOf,
  VisitIdSchema,
} from "@instrument-org/workspace/electron";
import { type WebContents } from "electron";
import { beforeEach, describe, expect, it, vi } from "vitest";

const marked = new Set<number>();
const kept = vi.hoisted(() => ({ targets: [] as string[] }));

vi.mock("@/electron-main/stores/workspace/muted-tabs", () => ({
  getMutedTabsStore: () => ({
    get: () => kept.targets,
    set: (_key: string, targets: string[]) => {
      kept.targets = targets;
    },
  }),
}));

vi.mock("./page-media", () => ({
  isSoundMarked: (id: number) => marked.has(id),
  pageMediaChanged: () => {},
}));

const {
  agentArrives,
  allowSoundOnceShown,
  carrySound,
  soundShown,
  hearOnReturn,
  allowSoundForPerson,
  setMutedByAgent,
  setMutedByPerson,
  soundState,
  startSound,
  takeSoundNews,
} = await import("./tab-sound");

let nextId = 1;

const target = (n: number) =>
  browserTargetOf(
    VisitIdSchema.parse(
      `tab_01M3G55N35541T2M6SWPS7${n.toString().padStart(4, "0")}`,
    ),
  );

/** A page's contents as far as its sound goes: muted or not, and its audio events. */
function page(targetId = target(nextId)) {
  const events = new EventEmitter();
  let muted = false;
  const contents = Object.assign(events, {
    id: nextId++,
    isAudioMuted: () => muted,
    setAudioMuted: (value: boolean) => {
      muted = value;
    },
  });
  // A stand-in with only what tab-sound.ts reads, so not a WebContents.
  const guest = contents as unknown as WebContents;
  startSound(guest, targetId);
  return {
    guest,
    /** The page starts making sound, as Chromium tells it. */
    sounds: () => {
      marked.add(contents.id);
      events.emit("audio-state-changed", { audible: true });
    },
  };
}

describe("tab sound", () => {
  beforeEach(() => {
    marked.clear();
    kept.targets = [];
    vi.useRealTimers();
  });

  it("starts muted, and a person's use lets it play", () => {
    const { guest } = page();
    expect(guest.isAudioMuted()).toBe(true);

    allowSoundForPerson(guest);

    expect(guest.isAudioMuted()).toBe(false);
  });

  it("starts the page of a tab the person went back to heard, once", () => {
    hearOnReturn(target(900));

    expect(page(target(900)).guest.isAudioMuted()).toBe(false);
    expect(page(target(900)).guest.isAudioMuted()).toBe(true);
  });

  it("forgets a return whose page never came up", () => {
    vi.useFakeTimers();
    hearOnReturn(target(901));
    vi.advanceTimersByTime(60_000);

    expect(page(target(901)).guest.isAudioMuted()).toBe(true);
  });

  it("keeps a tab the person muted muted by them in its next guest, until they unmute it", () => {
    setMutedByPerson(page(target(902)).guest, true);
    hearOnReturn(target(902));
    const next = page(target(902)).guest;
    allowSoundForPerson(next);

    expect(next.isAudioMuted()).toBe(true);
    expect(soundState(next)).toBe("mutedByPerson");

    setMutedByPerson(next, false);
    hearOnReturn(target(902));
    expect(page(target(902)).guest.isAudioMuted()).toBe(false);
  });

  it("leaves a page the person muted theirs when the agent mutes it too", () => {
    const { guest } = page();
    setMutedByPerson(guest, true);

    expect(setMutedByAgent(guest, true)).toEqual({ state: "mutedByPerson" });
    expect(setMutedByAgent(guest, false)).toMatchObject({ refused: true });
  });

  it("lets a page the person opened out of sight be heard once it is shown", () => {
    const opened = page().guest;
    const agents = page().guest;
    allowSoundOnceShown(opened, false);
    expect(opened.isAudioMuted()).toBe(true);

    soundShown(opened);
    soundShown(agents);

    expect(opened.isAudioMuted()).toBe(false);
    expect(agents.isAudioMuted()).toBe(true);
  });

  it("carries a page's sound to its guest in another window", () => {
    const heard = page(target(903)).guest;
    allowSoundForPerson(heard);
    carrySound(heard, target(903));
    carrySound(page(target(904)).guest, target(904));
    const byAgent = page(target(905)).guest;
    setMutedByAgent(byAgent, false);
    carrySound(byAgent, target(905));

    expect(page(target(903)).guest.isAudioMuted()).toBe(false);
    expect(page(target(904)).guest.isAudioMuted()).toBe(true);
    const moved = page(target(905)).guest;
    agentArrives(moved);
    expect(moved.isAudioMuted()).toBe(false);
  });

  it("mutes a silent page again when an agent arrives, but not one playing", () => {
    const silent = page();
    const playing = page();
    allowSoundForPerson(silent.guest);
    allowSoundForPerson(playing.guest);
    playing.sounds();

    agentArrives(silent.guest);
    agentArrives(playing.guest);

    expect(silent.guest.isAudioMuted()).toBe(true);
    expect(playing.guest.isAudioMuted()).toBe(false);
  });

  it("keeps a page the agent unmuted playing through its later commands", () => {
    const { guest } = page();

    expect(setMutedByAgent(guest, false)).toEqual({ state: "silent" });
    agentArrives(guest);

    expect(guest.isAudioMuted()).toBe(false);
  });

  it("refuses the agent's unmute of a page the person muted, until they unmute it", () => {
    const { guest, sounds } = page();
    setMutedByAgent(guest, false);
    sounds();
    setMutedByPerson(guest, true);
    allowSoundForPerson(guest);

    expect(setMutedByAgent(guest, false)).toEqual({
      refused: true,
      state: "mutedByPerson",
    });
    expect(takeSoundNews(guest)).toEqual(["mutedByPerson"]);

    setMutedByPerson(guest, false);
    expect(takeSoundNews(guest)).toEqual(["unmutedByPerson"]);
    expect(setMutedByAgent(guest, true)).toEqual({ state: "muted" });
    expect(setMutedByAgent(guest, false)).toEqual({ state: "playing" });
  });

  it("tells the agent once that sound its command started is muted", () => {
    const { guest, sounds } = page();
    agentArrives(guest);
    sounds();

    expect(soundState(guest)).toBe("muted");
    expect(takeSoundNews(guest)).toEqual(["startedMuted"]);
    expect(takeSoundNews(guest)).toEqual([]);
  });

  it("says nothing of muted sound on a page no agent drove", () => {
    const { guest, sounds } = page();
    sounds();

    expect(takeSoundNews(guest)).toEqual([]);
  });
});

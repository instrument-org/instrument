import { EventEmitter } from "node:events";
import { type WebContents } from "electron";
import { beforeEach, describe, expect, it, vi } from "vitest";

const marked = new Set<number>();

vi.mock("./page-media", () => ({
  isSoundMarked: (id: number) => marked.has(id),
  pageMediaChanged: () => {},
}));

const {
  agentArrives,
  allowSoundForPerson,
  setMutedByAgent,
  setMutedByPerson,
  soundState,
  startMuted,
  takeSoundNews,
} = await import("./tab-sound");

let nextId = 1;

/** A page's contents as far as its sound goes: muted or not, and its audio events. */
function page() {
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
  startMuted(guest);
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
  });

  it("starts muted, and a person's use lets it play", () => {
    const { guest } = page();
    expect(guest.isAudioMuted()).toBe(true);

    allowSoundForPerson(guest);

    expect(guest.isAudioMuted()).toBe(false);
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

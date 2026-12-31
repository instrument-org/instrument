import { type ChatId } from "@instrument-org/workspace/client";
import {
  type Draft,
  type DraftOpBatch,
  type DraftsSnapshot,
} from "@/shared/drafts";
import { createStore } from "jotai";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import {
  applyDraftOpsAtom,
  claimDraftAgainAtom,
  draftsAtom,
  rebase,
  resetDrafts,
  shownDrafts,
  type Sync,
} from "./store";

const CHAT = "2026-10-19-what-s-my-latest-tweet" as ChatId;

const draft = (id: string, more: Partial<Draft> = {}): Draft => ({
  createdAt: 1,
  id,
  updatedAt: 1,
  words: "",
  ...more,
});

const batch = (seq: number, ops: DraftOpBatch["ops"]): DraftOpBatch => ({
  client: "me",
  ops,
  seq,
});

afterEach(() => {
  resetDrafts();
});

describe("a window's drafts", () => {
  it("show what the window sent before main says it has it", () => {
    const sync: Sync = {
      confirmed: { acks: {}, drafts: [draft("a", { words: "Plan" })] },
      pending: [batch(1, [{ id: "a", type: "remove" }])],
    };
    expect(shownDrafts(sync)).toEqual([]);
  });

  // The window took a draft away while main, a beat behind, was still
  // telling it about the draft as the folder had it. The change from main
  // arrives first and must not bring the draft back.
  it("keep a change still on its way over a snapshot sent before main had it", () => {
    const sent: Sync = {
      confirmed: { acks: { me: 0 }, drafts: [draft("a")] },
      pending: [batch(1, [{ id: "a", type: "remove" }])],
    };

    const crossed = rebase(
      sent,
      {
        acks: { me: 0 },
        drafts: [draft("a", { chatId: CHAT, words: "what's my latest tweet" })],
      },
      "me",
    );
    expect(shownDrafts(crossed)).toEqual([]);
    expect(crossed.pending).toHaveLength(1);

    const settled = rebase(crossed, { acks: { me: 1 }, drafts: [] }, "me");
    expect(settled.pending).toEqual([]);
    expect(shownDrafts(settled)).toEqual([]);
  });

  it("take in a change made elsewhere under one of their own", () => {
    const typing: Sync = {
      confirmed: { acks: { me: 0 }, drafts: [draft("a", { words: "Plan" })] },
      pending: [
        batch(1, [
          { at: 2, id: "a", set: { words: "Plan the trip" }, type: "update" },
        ]),
      ],
    };

    const fromPhone = rebase(
      typing,
      {
        acks: { me: 0 },
        drafts: [draft("a", { projectId: "travel", words: "Plan" })],
      },
      "me",
    );

    expect(shownDrafts(fromPhone)).toEqual([
      draft("a", { projectId: "travel", updatedAt: 2, words: "Plan the trip" }),
    ]);
  });

  it("show main's answer once it has applied what the window sent", async () => {
    resetDrafts([draft("a", { words: "Plan" })]);
    const store = createStore();
    store.sub(draftsAtom, () => undefined);

    await store.set(applyDraftOpsAtom, [
      { at: 2, id: "a", set: { words: "Plan the trip" }, type: "update" },
    ]);

    expect(store.get(draftsAtom).map((entry) => entry.words)).toEqual([
      "Plan the trip",
    ]);
  });
});

it("a draft claimed again keeps its own words, which its message can say more than", async () => {
  resetDrafts([draft("a", { chatId: CHAT })]);
  const store = createStore();

  await store.set(claimDraftAgainAtom, {
    chatId: CHAT,
    id: "a",
    words: "Review the 1 added file to help with this request.",
  });

  expect(store.get(draftsAtom)).toMatchObject([
    { send: { chatId: CHAT, stage: "sending" }, words: "" },
  ]);
});

describe("whether main has read the drafts", () => {
  it("is not until main sends a snapshot of the folder read", async () => {
    let send: ((snapshot: DraftsSnapshot) => void) | undefined;
    const initial: DraftsSnapshot = { acks: {}, drafts: [], loading: true };
    const api = window.api;
    Object.defineProperty(window, "api", {
      configurable: true,
      value: {
        ...api,
        drafts: {
          apply: () => Promise.resolve(),
          initial,
          onChange: (listener: (snapshot: DraftsSnapshot) => void) => {
            send = listener;
            return () => undefined;
          },
        },
      },
    });
    onTestFinished(() => {
      Object.defineProperty(window, "api", { configurable: true, value: api });
      vi.resetModules();
    });
    vi.resetModules();
    const { draftsAtom: drafts, draftsLoadedAtom } = await import("./store");
    const jotai = createStore();
    const stop = jotai.sub(draftsLoadedAtom, () => undefined);

    expect(jotai.get(draftsLoadedAtom)).toBe(false);
    send?.({ ...initial, drafts: [draft("a", { words: "Plan" })] });
    expect(jotai.get(draftsLoadedAtom)).toBe(false);
    send?.({ acks: {}, drafts: [draft("a", { words: "Plan" })] });
    expect(jotai.get(draftsLoadedAtom)).toBe(true);
    expect(jotai.get(drafts).map((entry) => entry.id)).toEqual(["a"]);

    stop();
  });
});

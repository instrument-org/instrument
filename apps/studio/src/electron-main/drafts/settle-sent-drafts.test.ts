import {
  applyDraftOps,
  type Draft,
  type DraftOp,
  type DraftsSnapshot,
} from "@/shared/drafts";
import {
  type ChatId,
  type DraftToSettle,
  type SentDraftsSettled,
} from "@instrument-org/workspace/electron";
import { describe, expect, it, vi } from "vitest";

vi.mock("../lib/capture-server-exception", () => ({
  captureServerException: vi.fn(),
}));

const { emitHostEnd, emitHostStarted } =
  await import("../lib/workspace-host-runs");
const { settleSentDraftsAtLaunch, settleSentDraftsOnLaterRuns } =
  await import("./settle-sent-drafts");

const CHAT = "2026-11-26-quiet-dishwashers" as ChatId;
const TWO_DAYS_AGO = Date.now() - 2 * 24 * 60 * 60 * 1000;

/** A draft another computer sent into CHAT two days ago. */
const sentElsewhere = (id: string): Draft => ({
  createdAt: TWO_DAYS_AGO,
  id,
  send: {
    chatId: CHAT,
    device: "device-elsewhere",
    messageId: `m-${id}`,
    stage: "sent",
  },
  updatedAt: TWO_DAYS_AGO,
  words: "Which is quietest?",
});

/**
 * The drafts as main's store keeps them, and a local copy of CHAT's records
 * that has the messages of the drafts in `inLocalCopy`, until the copier's
 * first look takes in the rest (`inFolder`).
 */
function launch({ drafts, inFolder }: { drafts: Draft[]; inFolder: string[] }) {
  let snapshot: DraftsSnapshot = { acks: {}, drafts, loading: true };
  const listeners = new Set<(snapshot: DraftsSnapshot) => void>();
  const inLocalCopy = new Set<string>();
  let markLooked: () => void = () => undefined;
  const looked = new Promise<void>((resolve) => {
    markLooked = resolve;
  });
  const applied: DraftOp[] = [];
  const settling = settleSentDraftsAtLaunch({
    apply: (ops) => {
      applied.push(...ops);
      change(applyDraftOps(snapshot.drafts, ops));
    },
    lookedOnce: () => looked,
    // What `settleSentDrafts` reads of the local copy, by the same rule.
    settle: (toSettle: DraftToSettle[]): Promise<SentDraftsSettled> =>
      Promise.resolve({
        finished: toSettle
          .filter((draft) => inLocalCopy.has(draft.id))
          .map((draft) => draft.id),
        left: [],
        released: toSettle
          .filter((draft) => draft.isOnItsWay && !inLocalCopy.has(draft.id))
          .map((draft) => draft.id),
      }),
    watch: (listener) => {
      listeners.add(listener);
      listener(snapshot);
      return () => {
        listeners.delete(listener);
      };
    },
  });
  function change(next: Draft[], { loading }: { loading?: true } = {}) {
    snapshot = { acks: {}, drafts: next, ...(loading ? { loading } : {}) };
    for (const listener of listeners) {
      listener(snapshot);
    }
  }
  return {
    applied,
    /** The store's first read of the drafts folder is over. */
    read: () => {
      change(snapshot.drafts);
    },
    /** The copier's first look is done, having taken in what the folder had. */
    looked: () => {
      for (const id of inFolder) {
        inLocalCopy.add(id);
      }
      markLooked();
    },
    change,
    settling,
    drafts: () => snapshot.drafts,
  };
}

describe("settling a launch's sends", () => {
  it("finishes a draft sent from another computer whose message only the copier brings, never giving it back", async () => {
    const run = launch({ drafts: [sentElsewhere("d1")], inFolder: ["d1"] });
    run.read();
    await Promise.resolve();
    run.looked();

    expect(await run.settling).toEqual({
      finished: ["d1"],
      left: [],
      released: [],
    });
    expect(run.applied).toEqual([{ id: "d1", type: "finish" }]);
  });

  it("gives back a draft whose message the folder does not have either", async () => {
    const run = launch({ drafts: [sentElsewhere("d1")], inFolder: [] });
    run.read();
    run.looked();

    await run.settling;

    expect(run.applied).toEqual([{ id: "d1", type: "release" }]);
    expect(run.drafts()[0]?.send).toBeUndefined();
  });

  it("leaves a draft changed since the launch read it", async () => {
    const run = launch({ drafts: [sentElsewhere("d1")], inFolder: [] });
    run.read();
    await Promise.resolve();
    // Sent again from this run before the copier's first look is done.
    run.change([{ ...sentElsewhere("d1"), updatedAt: Date.now() }]);
    run.looked();

    expect((await run.settling).left).toEqual([
      { id: "d1", reason: "it changed since the launch read it" },
    ]);
    expect(run.applied).toEqual([]);
  });
});

describe("settling sends again on a later run of the host process", () => {
  it("finishes a draft whose turn ended while no run was up, as the next run starts", async () => {
    // Sent from this computer, and its turn ended with the run that crashed,
    // so no turn's end said it was answered.
    const sentHere: Draft = {
      createdAt: TWO_DAYS_AGO,
      id: "d1",
      send: { chatId: CHAT, messageId: "m-d1", stage: "sent" },
      updatedAt: TWO_DAYS_AGO,
      words: "Which is quietest?",
    };
    const applied: DraftOp[] = [];
    let settling: Promise<unknown> = Promise.resolve();
    const stop = settleSentDraftsOnLaterRuns(() => {
      settling = settleSentDraftsAtLaunch({
        apply: (ops) => {
          applied.push(...ops);
        },
        lookedOnce: () => Promise.resolve(),
        settle: (toSettle) =>
          Promise.resolve({
            finished: toSettle.map((draft) => draft.id),
            left: [],
            released: [],
          }),
        watch: (listener) => {
          listener({ acks: {}, drafts: [sentHere] });
          return () => undefined;
        },
      });
      return settling;
    });

    emitHostStarted(2);
    await settling;
    stop();

    expect(applied).toEqual([{ id: "d1", type: "finish" }]);
  });

  it("leaves a draft sent while no run was up to the run that starts", async () => {
    const sending = (id: string, updatedAt: number): Draft => ({
      createdAt: TWO_DAYS_AGO,
      id,
      send: { chatId: CHAT, stage: "sending" },
      updatedAt,
      words: "Which is quietest?",
    });
    // Claimed before the run crashed, its message never written.
    const lostWithTheRun = sending("d1", TWO_DAYS_AGO);
    // Claimed after, its message on its way to the next run.
    const onItsWay = sending("d2", Date.now() + 60_000);
    const applied: DraftOp[] = [];
    let settling: Promise<unknown> = Promise.resolve();
    const stop = settleSentDraftsOnLaterRuns((updatedBefore) => {
      settling = settleSentDraftsAtLaunch({
        apply: (ops) => {
          applied.push(...ops);
        },
        lookedOnce: () => Promise.resolve(),
        // No chat holds a message from either, as the rule reads it then.
        settle: (toSettle) =>
          Promise.resolve({
            finished: [],
            left: [],
            released: toSettle.map((draft) => draft.id),
          }),
        updatedBefore,
        watch: (listener) => {
          listener({ acks: {}, drafts: [lostWithTheRun, onItsWay] });
          return () => undefined;
        },
      });
      return settling;
    });

    emitHostEnd({ pid: 4242, reason: "crashed", run: 1 });
    emitHostStarted(2);
    await settling;
    stop();

    expect(applied).toEqual([{ id: "d1", type: "release" }]);
  });

  it("settles nothing as the launch's own run starts", () => {
    const settle = vi.fn(() => Promise.resolve());
    const stop = settleSentDraftsOnLaterRuns(settle);

    emitHostStarted(1);
    stop();

    expect(settle).not.toHaveBeenCalled();
  });

  it("leaves a draft claimed after it began listening to a later run it heard no end of", () => {
    const settle = vi.fn((_updatedBefore: number) => Promise.resolve());
    const stop = settleSentDraftsOnLaterRuns(settle);
    const claimedAfter = Date.now() + 60_000;

    emitHostStarted(2);
    stop();

    expect(settle).toHaveBeenCalledOnce();
    expect(settle.mock.calls[0]?.[0]).toBeLessThan(claimedAfter);
  });
});

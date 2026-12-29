import {
  applyDraftOps,
  type Draft,
  type DraftOp,
  type DraftsSnapshot,
} from "@/shared/drafts";
import { type ChatId } from "@instrument-org/workspace/schemas";
import {
  type DraftToSettle,
  type SentDraftsSettled,
} from "@instrument-org/workspace/upgrade";
import { describe, expect, it } from "vitest";

import { settleSends } from "./settle-sent-drafts";

const CHAT = "2026-11-26-quiet-dishwashers" as ChatId;
const HERE = "device-here";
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
  const settling = settleSends({
    apply: (ops) => {
      applied.push(...ops);
      change(applyDraftOps(snapshot.drafts, ops));
    },
    deviceId: HERE,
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
      { id: "d1", reason: "it changed since it was read" },
    ]);
    expect(run.applied).toEqual([]);
  });
});

describe("settling sends as the workspace's word is heard again", () => {
  const CUTOFF = Date.parse("2026-11-26T10:00:00.000Z");
  const sending = (
    id: string,
    { at, device = HERE }: { at: number; device?: string },
  ): Draft => ({
    createdAt: TWO_DAYS_AGO,
    id,
    send: { chatId: CHAT, device, stage: "sending" },
    updatedAt: at,
    words: "Which is quietest?",
  });
  /** Settles `drafts` with CHAT having the messages of `inChat`, answering the ops. */
  const settled = async (
    drafts: Draft[],
    {
      beingSent,
      copied = {},
      inChat = [],
      only,
    }: {
      beingSent?: string;
      /** When the last copy into a draft's folder was whole, by its id. */
      copied?: Partial<Record<string, number>>;
      inChat?: string[];
      only?: string[];
    },
  ) => {
    const applied: DraftOp[] = [];
    await settleSends({
      apply: (ops) => {
        applied.push(...ops);
      },
      claimedBefore: CUTOFF,
      deviceId: HERE,
      isBeingSent: (id) => id === beingSent,
      lastCopyAt: (id) => copied[id],
      lookedOnce: () => Promise.resolve(),
      ...(only && { only }),
      settle: (toSettle) =>
        Promise.resolve({
          finished: toSettle.flatMap(({ id }) =>
            inChat.includes(id) ? [id] : [],
          ),
          left: [],
          released: toSettle.flatMap(({ id }) =>
            inChat.includes(id) ? [] : [id],
          ),
        }),
      watch: (listener) => {
        listener({ acks: {}, drafts });
        return () => undefined;
      },
    });
    return applied;
  };

  it("gives back a draft claimed before with no message, and leaves one claimed since", async () => {
    expect(
      await settled(
        [
          sending("before", { at: CUTOFF - 1 }),
          sending("since", { at: CUTOFF }),
        ],
        {},
      ),
    ).toEqual([{ id: "before", type: "release" }]);
  });

  it("finishes a draft of this computer's claimed since whose message is there", async () => {
    expect(
      await settled(
        [
          sending("here", { at: CUTOFF }),
          sending("elsewhere", { at: CUTOFF, device: "device-elsewhere" }),
        ],
        { inChat: ["here", "elsewhere"] },
      ),
    ).toEqual([{ id: "here", type: "finish" }]);
  });

  it("counts from a draft's last copy, for it and for those waiting behind it in its chat", async () => {
    const elsewhere = sending("elsewhere", { at: CUTOFF - 1 });
    expect(
      await settled(
        [
          sending("copied", { at: CUTOFF - 2 }),
          sending("behind", { at: CUTOFF - 1 }),
          {
            ...elsewhere,
            send: {
              chatId: "2026-11-26-paint-colors" as ChatId,
              device: HERE,
              stage: "sending",
            },
          },
        ],
        { copied: { copied: CUTOFF, elsewhere: CUTOFF - 1 } },
      ),
    ).toEqual([{ id: "elsewhere", type: "release" }]);
  });

  it("settles only the drafts it is asked to", async () => {
    expect(
      await settled(
        [
          sending("closed", { at: CUTOFF - 1 }),
          sending("open", { at: CUTOFF - 1 }),
        ],
        { only: ["closed"] },
      ),
    ).toEqual([{ id: "closed", type: "release" }]);
  });

  it.each<[string, Partial<Draft>, DraftOp[]]>([
    [
      "gives back a closed window's draft whose last file landed as its chat was read",
      {
        attached: [
          {
            kind: "file",
            mediaType: "video/quicktime",
            name: "a.mov",
            path: "/a.mov",
            size: 1,
          },
        ],
      },
      [{ id: "closed", type: "release" }],
    ],
    [
      "leaves a closed window's draft sent again as its chat was read",
      { updatedAt: CUTOFF },
      [],
    ],
  ])("%s", async (_, meanwhile, ops) => {
    const claimed = sending("closed", { at: CUTOFF - 1 });
    let hear: (snapshot: DraftsSnapshot) => void = () => undefined;
    const applied: DraftOp[] = [];
    await settleSends({
      apply: (each) => {
        applied.push(...each);
      },
      deviceId: HERE,
      lookedOnce: () => Promise.resolve(),
      only: ["closed"],
      settle: (toSettle) => {
        hear({ acks: {}, drafts: [{ ...claimed, ...meanwhile }] });
        return Promise.resolve({
          finished: [],
          left: [],
          released: toSettle.map(({ id }) => id),
        });
      },
      watch: (listener) => {
        hear = listener;
        listener({ acks: {}, drafts: [claimed] });
        return () => undefined;
      },
    });
    expect(applied).toEqual(ops);
  });

  it("leaves a draft main is sending again itself", async () => {
    expect(
      await settled([sending("asked", { at: CUTOFF - 1 })], {
        beingSent: "asked",
      }),
    ).toEqual([]);
  });
});

import {
  type Draft,
  type DraftOp,
  type DraftsSnapshot,
  isOnItsWay,
} from "@/shared/drafts";
import {
  type ChatId,
  type DraftToSettle,
  type SentDraftsSettled,
} from "@instrument-org/workspace/electron";

import { onHostEnd, onHostStarted } from "../lib/workspace-host-runs";

/** The chat a draft is pointed at: the one it is on its way into, else the one a reply is for. */
function chatOf(draft: Draft): ChatId | undefined {
  return draft.send?.stage === "sending" || draft.send?.stage === "sent"
    ? draft.send.chatId
    : draft.chatId;
}

/**
 * Settles the drafts a launch finds pointed at a chat, by the rule
 * `lib/drafts/send.ts` gives (`settleSentDrafts`): a draft whose chat holds
 * its message is finished, and one on its way whose chat holds none is the
 * person's again. Runs in main, the drafts' one writer, as ops.
 *
 * Waits for the drafts' first read and for the records copier's first look:
 * until then the local copy can be missing a message another computer
 * wrote, and a draft it sent would read as never sent. Only a draft still as
 * the first read found it is changed, so one this run has claimed, edited
 * or read anew since is left to its turn's end or the next launch, and
 * where `updatedBefore` is given, so is one last updated at or after it.
 */
export async function settleSentDraftsAtLaunch({
  apply,
  lookedOnce,
  settle,
  updatedBefore,
  watch,
}: {
  /** Changes the drafts, as a window's ops would. */
  apply: (ops: DraftOp[]) => void;
  /** Answers once the records copier has looked through the workspace folder. */
  lookedOnce: () => Promise<void>;
  /** The rule, over the chats' records in the local copy. */
  settle: (drafts: DraftToSettle[]) => Promise<SentDraftsSettled>;
  /** Settles only the drafts last updated before it (`updatedAt`), where given. */
  updatedBefore?: number;
  /** Hears the drafts as they are and at each change; answers the stop. */
  watch: (listener: (snapshot: DraftsSnapshot) => void) => () => void;
}): Promise<SentDraftsSettled> {
  let now: readonly Draft[] = [];
  let markRead: (drafts: readonly Draft[]) => void = () => undefined;
  const firstRead = new Promise<readonly Draft[]>((resolve) => {
    markRead = resolve;
  });
  const unwatch = watch((snapshot) => {
    if (snapshot.loading) {
      return;
    }
    now = snapshot.drafts;
    markRead(snapshot.drafts);
  });
  try {
    const read = await firstRead;
    await lookedOnce();
    const found =
      updatedBefore === undefined
        ? read
        : read.filter((draft) => draft.updatedAt < updatedBefore);
    const updatedSince = read
      .filter((draft) => !found.includes(draft))
      .map((draft) => ({
        id: draft.id,
        reason: "it was updated after the run before ended",
      }));
    const settled = await settle(
      found.flatMap((draft): DraftToSettle[] => {
        const chatId = chatOf(draft);
        if (chatId === undefined) {
          return [];
        }
        const sender =
          draft.send?.stage === "sending" || draft.send?.stage === "sent"
            ? draft.send.device
            : undefined;
        return [
          {
            chatId,
            id: draft.id,
            isOnItsWay: isOnItsWay(draft),
            ...(sender === undefined ? {} : { sender }),
            updatedAt: draft.updatedAt,
          },
        ];
      }),
    );
    // The store keeps a draft's object until the draft changes.
    const unchanged = new Set(
      found.filter((draft) => now.includes(draft)).map((draft) => draft.id),
    );
    const finished = settled.finished.filter((id) => unchanged.has(id));
    const released = settled.released.filter((id) => unchanged.has(id));
    const ops = [
      ...finished.map((id): DraftOp => ({ id, type: "finish" })),
      ...released.map((id): DraftOp => ({ id, type: "release" })),
    ];
    if (ops.length > 0) {
      apply(ops);
    }
    const changed = [...settled.finished, ...settled.released]
      .filter((id) => !unchanged.has(id))
      .map((id) => ({ id, reason: "it changed since the launch read it" }));
    return {
      finished,
      left: [...settled.left, ...changed, ...updatedSince],
      released,
    };
  } finally {
    unwatch();
  }
}

/**
 * Settles the drafts again (`settle`, the launch's rule) as each run of the
 * workspace's host process that starts from now on does: a turn that ended
 * while no run was up was heard by nothing, so its drafts would wait for
 * the next launch. Only the drafts last updated before the run before
 * ended (`updatedBefore`): one claimed since is on its way to the run that
 * starts, which may not have written its message yet. The first run is the
 * launch's, which settles them itself; a later run with no end heard takes
 * this call's own time as the cutoff, which no draft claimed since passes.
 * Answers the stop.
 */
export function settleSentDraftsOnLaterRuns(
  settle: (updatedBefore: number) => Promise<unknown>,
): () => void {
  const subscribedAt = Date.now();
  let endedAt: number | undefined;
  const stopHearingEnds = onHostEnd(() => {
    endedAt = Date.now();
  });
  const stopHearingStarts = onHostStarted((run) => {
    if (run === 1) {
      return;
    }
    void settle(endedAt ?? subscribedAt);
  });
  return () => {
    stopHearingEnds();
    stopHearingStarts();
  };
}

import {
  claimTook,
  type Draft,
  type DraftOp,
  type DraftsSnapshot,
  isOnItsWay,
} from "@/shared/drafts";
import { type ChatId } from "@instrument-org/workspace/schemas";
import {
  type DraftToSettle,
  type SentDraftsSettled,
} from "@instrument-org/workspace/upgrade";

/** The chat a draft is pointed at: the one it is on its way into, else the one a reply is for. */
function chatOf(draft: Draft): ChatId | undefined {
  return draft.send?.stage === "sending" || draft.send?.stage === "sent"
    ? draft.send.chatId
    : draft.chatId;
}

/** The computer sending a draft that is on its way, where the draft names it. */
function senderOf(draft: Draft): string | undefined {
  return draft.send?.stage === "sending" || draft.send?.stage === "sent"
    ? draft.send.device
    : undefined;
}

/**
 * Settles the drafts pointed at a chat, by the rule `lib/drafts/send.ts`
 * gives (`settleSentDrafts`): a draft whose chat holds its message is
 * finished, and one on its way whose chat holds none is the person's again.
 * Runs in main, the drafts' one writer, as ops: at a launch, over every
 * draft the launch finds, and each time the workspace's word to the app is
 * heard again (`draftsReader`), when what was told of a draft meanwhile was
 * told to no one. Also over what a window was sending (`only`) as it closes
 * or loads again, since a message it had not sent yet went with its page.
 *
 * Waits for the drafts' first read and for the records copier's first look:
 * until then the local copy can be missing a message another computer
 * wrote, and a draft it sent would read as never sent. Only a draft still as
 * it was found is changed, so one claimed, edited or read anew since is left
 * to its turn's end or the next settling. One a gone window was sending
 * (`only`) has no next settling, so it is changed while that window's claim
 * stands, whatever else of it changed: the last of its files can land
 * meanwhile.
 *
 * Where `claimedBefore` is given, a draft last updated at or after it may
 * still be on its way to the workspace, its message in no chat yet, so it is
 * finished where its message is there and never given back. Its message
 * waits for the files being copied into its folder, and for the messages
 * pressed before it into its chat, so it is as new as the last copy into the
 * folder of any draft on its way into that chat (`lastCopyAt`).
 */
export async function settleSends({
  apply,
  claimedBefore = Number.POSITIVE_INFINITY,
  deviceId,
  isBeingSent = () => false,
  lastCopyAt = () => undefined,
  lookedOnce,
  only,
  settle,
  watch,
}: {
  /** Changes the drafts, as a window's ops would. */
  apply: (ops: DraftOp[]) => void;
  claimedBefore?: number;
  /** This computer's device id, which a draft it sends names as its `send.device`. */
  deviceId: string;
  /** Whether main is sending the draft now, which settles it itself. */
  isBeingSent?: (draftId: string) => boolean;
  /** When the last copy into a draft's folder was whole, or now while one is made. */
  lastCopyAt?: (draftId: string) => number | undefined;
  /** Answers once the records copier has looked through the workspace folder. */
  lookedOnce: () => Promise<void>;
  /** The drafts to settle, by id: every one where it is left out. */
  only?: readonly string[];
  /** The rule, over the chats' records. */
  settle: (drafts: DraftToSettle[]) => Promise<SentDraftsSettled>;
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
    const isEarlier = (draft: Draft) =>
      draft.updatedAt < claimedBefore &&
      now.every(
        (each) =>
          !isOnItsWay(each) ||
          chatOf(each) !== chatOf(draft) ||
          (lastCopyAt(each.id) ?? 0) < claimedBefore,
      );
    const found = read.filter(
      (draft) =>
        !isBeingSent(draft.id) &&
        (only === undefined || only.includes(draft.id)) &&
        (isEarlier(draft) ||
          (isOnItsWay(draft) && (senderOf(draft) ?? deviceId) === deviceId)),
    );
    await lookedOnce();
    const settled = await settle(
      found.flatMap((draft): DraftToSettle[] => {
        const chatId = chatOf(draft);
        const sender = senderOf(draft);
        return chatId === undefined
          ? []
          : [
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
      found
        .filter((draft) =>
          only !== undefined && draft.send?.stage === "sending"
            ? claimTook(
                now.find(({ id }) => id === draft.id),
                { at: draft.updatedAt, chatId: draft.send.chatId },
              )
            : now.includes(draft),
        )
        .map((draft) => draft.id),
    );
    const mayGiveBack = new Set(
      found.filter(isEarlier).map((draft) => draft.id),
    );
    const finished = settled.finished.filter((id) => unchanged.has(id));
    const released = settled.released.filter(
      (id) => unchanged.has(id) && mayGiveBack.has(id),
    );
    const ops = [
      ...finished.map((id): DraftOp => ({ id, type: "finish" })),
      ...released.map((id): DraftOp => ({ id, type: "release" })),
    ];
    if (ops.length > 0) {
      apply(ops);
    }
    const changed = [...settled.finished, ...settled.released]
      .filter((id) => !unchanged.has(id))
      .map((id) => ({ id, reason: "it changed since it was read" }));
    const onTheirWay = settled.released
      .filter((id) => unchanged.has(id) && !mayGiveBack.has(id))
      .map((id) => ({ id, reason: "its message may still be on its way" }));
    return {
      finished,
      left: [...settled.left, ...changed, ...onTheirWay],
      released,
    };
  } finally {
    unwatch();
  }
}

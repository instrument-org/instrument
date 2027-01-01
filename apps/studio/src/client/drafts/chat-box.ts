import {
  claimTook,
  type Draft,
  type DraftAttachment,
  holdsSomething,
  isOnItsWay,
  repliesOf,
} from "@/shared/drafts";
import { type ChatId } from "@instrument-org/workspace/client";
import { atom } from "jotai";
import { atomFamily, selectAtom } from "jotai/utils";
import { isEqual } from "radashi";
import { ulid } from "ulid";

import { type DraftLink, draftLinksOf } from "@/shared/window/draft-links";

import { windowTabsAtom } from "@/client/components/window/window-tabs";
import { chatShownIn } from "@/shared/window/tab-model";

import { cancelWords, flushWords } from "./settle-words";
import { applyDraftOpsAtom, draftsAtom, releaseDraftAtom } from "./store";

/**
 * A chat's own box, and the reply waiting in it.
 *
 * A reply is a draft of the chat's in Drafts, like the draft a new chat is
 * written in, so a reply left half-typed is on disk where the person can find
 * it, survives a relaunch, and can be read on another device. A chat may have
 * several, and its box writes into one of them at a time.
 */

/**
 * Which reply each chat's box is writing into, in this window: the one it
 * took up, or null where it took up none, which an emptied box and one whose
 * reply was just sent both are. A chat not named here has taken nothing up
 * yet, so its box reads the newest of the chat's replies, which is what a
 * chat opened for the first time since a launch finds.
 *
 * Held rather than worked out from which reply is newest: a box that worked
 * it out would, the moment the reply it was writing into went, land the next
 * words typed in another reply the person had already written.
 */
export type ChatBoxes = Partial<Record<ChatId, null | string>>;

export const chatBoxesAtom = atom<ChatBoxes>({});

/** The reply a chat's box is writing into, or nothing for a box writing into none. */
export function replyInBox(
  drafts: Draft[],
  boxes: ChatBoxes,
  chatId: ChatId,
): Draft | undefined {
  const writingInto = boxes[chatId];
  if (writingInto === null) {
    return undefined;
  }
  const replies = repliesOf(drafts, chatId);
  return writingInto === undefined
    ? newestOf(replies)
    : replies.find((draft) => draft.id === writingInto);
}

/**
 * The reply a chat's box is writing into, by its id, with the pages, apps
 * and chats it names: one value until either changes, so a write of the
 * reply's words leaves what reads it as it was.
 */
export const replyLinksAtom = atomFamily((chatId: ChatId) =>
  selectAtom(
    atom((get) => replyInBox(get(draftsAtom), get(chatBoxesAtom), chatId)),
    (draft): { draftId: string; links: DraftLink[] } | undefined =>
      draft && { draftId: draft.id, links: draftLinksOf(draft) },
    (one, other) => JSON.stringify(one) === JSON.stringify(other),
  ),
);

/**
 * A chat's replies waiting that its box is not writing into, newest first:
 * what the control over the box counts and offers.
 */
export function otherRepliesOf(
  drafts: Draft[],
  boxes: ChatBoxes,
  chatId: ChatId,
): Draft[] {
  const inTheBox = replyInBox(drafts, boxes, chatId);
  return repliesOf(drafts, chatId)
    .filter((draft) => draft.id !== inTheBox?.id)
    .toSorted((one, other) => other.updatedAt - one.updatedAt);
}

function newestOf(drafts: Draft[]): Draft | undefined {
  return drafts.reduce<Draft | undefined>(
    (newest, draft) =>
      newest === undefined || draft.updatedAt >= newest.updatedAt
        ? draft
        : newest,
    undefined,
  );
}

/** Where a chat's box keeps the words it has waiting to be written, among the composers'. */
export function chatBoxWordsKey(chatId: ChatId): string {
  return `chat:${chatId}`;
}

const bindBoxAtom = atom(
  null,
  (
    _get,
    set,
    { chatId, draftId }: { chatId: ChatId; draftId: null | string },
  ) => {
    set(chatBoxesAtom, (boxes) =>
      boxes[chatId] === draftId ? boxes : { ...boxes, [chatId]: draftId },
    );
  },
);

/**
 * A chat's box as it first draws: it writes into the reply it shows, or into
 * nothing where it shows none, from here on. Held from the start, so a reply
 * that arrives later (another window's, another device's) waits beside the
 * one the box writes into; a box writing into none takes it up instead
 * (`takeUpArrivedReplyAtom`).
 */
export const takeUpBoxAtom = atom(null, (get, set, chatId: ChatId) => {
  if (get(chatBoxesAtom)[chatId] !== undefined) {
    return;
  }
  set(bindBoxAtom, {
    chatId,
    draftId:
      replyInBox(get(draftsAtom), get(chatBoxesAtom), chatId)?.id ?? null,
  });
});

/**
 * A box writing into nothing takes up a reply started for its chat
 * elsewhere (another window, another device) while it was empty, so the
 * chat never ends up with two replies where the person meant one. A box
 * whose reply was sent or thrown away from another window writes into nothing
 * too, though it still names that reply, which comes back to it where the
 * send fails before another arrives. `known`
 * is every reply the box has already seen, which it leaves alone: one the
 * person put aside stays aside. Answers with the reply taken up, for the
 * composer to show.
 */
export const takeUpArrivedReplyAtom = atom(
  null,
  (
    get,
    set,
    { chatId, known }: { chatId: ChatId; known: ReadonlySet<string> },
  ): Draft | undefined => {
    const writingInto = get(chatBoxesAtom)[chatId];
    const replies = repliesOf(get(draftsAtom), chatId);
    if (
      writingInto === undefined ||
      replies.some((draft) => draft.id === writingInto)
    ) {
      return undefined;
    }
    const arrived = newestOf(replies.filter((draft) => !known.has(draft.id)));
    if (arrived !== undefined) {
      set(bindBoxAtom, { chatId, draftId: arrived.id });
    }
    return arrived;
  },
);

/**
 * A reply made for a chat's box, and written into from here: for words typed
 * into a box writing into none, and for a paste, which is on disk the moment
 * it arrives and so needs a draft before any words have settled into one.
 * Answers with its id.
 */
export const makeReplyAtom = atom(
  null,
  (
    _get,
    set,
    { chatId, words = "" }: { chatId: ChatId; words?: string },
  ): string => {
    const now = Date.now();
    const draft: Draft = {
      chatId,
      createdAt: now,
      id: ulid(),
      updatedAt: now,
      words,
    };
    void set(applyDraftOpsAtom, [{ draft, type: "create" }]);
    set(bindBoxAtom, { chatId, draftId: draft.id });
    return draft.id;
  },
);

/** The reply a chat's box writes into, by its id, made where it writes into none. */
export const boxReplyAtom = atom(
  null,
  (get, set, chatId: ChatId): string =>
    replyInBox(get(draftsAtom), get(chatBoxesAtom), chatId)?.id ??
    set(makeReplyAtom, { chatId }),
);

/**
 * Writes what is in a chat's box into the reply it is writing into. A reply
 * is made where the box was writing into none and there is something to
 * keep, and taken away where the box was emptied by hand and nothing was
 * pasted or attached into it: an emptied box is writing into nothing, so the
 * next words typed start a reply of their own instead of landing in another.
 * The box counts (`hasItems`) as well as the reply, which has a picture only
 * once its bytes are written into the reply's folder.
 */
export const keepChatBoxAtom = atom(
  null,
  (
    get,
    set,
    {
      chatId,
      hasItems,
      words,
    }: { chatId: ChatId; hasItems: boolean; words: string },
  ) => {
    const draft = replyInBox(get(draftsAtom), get(chatBoxesAtom), chatId);
    if (draft === undefined) {
      if (words.trim() !== "") {
        set(makeReplyAtom, { chatId, words });
      }
      return;
    }
    if (!hasItems && !holdsSomething({ ...draft, words })) {
      void set(applyDraftOpsAtom, [{ id: draft.id, type: "remove" }]);
      set(bindBoxAtom, { chatId, draftId: null });
      return;
    }
    if (draft.words !== words) {
      void set(applyDraftOpsAtom, [
        { at: Date.now(), id: draft.id, set: { words }, type: "update" },
      ]);
    }
    set(bindBoxAtom, { chatId, draftId: draft.id });
  },
);

/**
 * The press of send in a chat's box: the reply in it, or one made for words
 * typed faster than they settle into one, is claimed for the chat with the
 * words it is sent with, and the box writes into nothing from here, so what
 * is typed while the send is in flight is a reply of its own. Answers with
 * the reply as it was at the press and, once its claim is on disk, the copy
 * another device is sending where that got there first (`claimTook`), which
 * is then the reply's message.
 */
export const beginReplySendAtom = atom(
  null,
  (
    get,
    set,
    { chatId, words }: { chatId: ChatId; words: string },
  ): {
    draftId: string;
    reply: Draft;
    sentElsewhere: Promise<Draft | undefined>;
  } => {
    cancelWords(chatBoxWordsKey(chatId));
    const inBox = replyInBox(get(draftsAtom), get(chatBoxesAtom), chatId);
    set(bindBoxAtom, { chatId, draftId: null });
    const now = Date.now();
    const draft: Draft = inBox ?? {
      chatId,
      createdAt: now,
      id: ulid(),
      updatedAt: now,
      words,
    };
    const sentElsewhere = set(applyDraftOpsAtom, [
      ...(inBox === undefined ? [{ draft, type: "create" as const }] : []),
      { at: now, chatId, id: draft.id, type: "claim", words },
    ]).then(() => {
      const read = get(draftsAtom).find((each) => each.id === draft.id);
      return read !== undefined &&
        isOnItsWay(read) &&
        !claimTook(read, { at: now, chatId })
        ? read
        : undefined;
    });
    return { draftId: draft.id, reply: { ...draft, words }, sentElsewhere };
  },
);

/**
 * What a reply had here at the press of send that the copy another device is
 * sending does not, kept as a reply of its own: words that read differently,
 * the comments and the pages, apps and chats it names, and the files and
 * folders in `attached`. In the box where nothing was typed since the press,
 * else waiting beside it. Answers with the reply, and whether the box writes
 * into it, or with nothing where the copy sent has it all.
 */
export const keepUnsentReplyAtom = atom(
  null,
  (
    get,
    set,
    {
      attached,
      chatId,
      reply,
      sent,
    }: {
      attached: DraftAttachment[];
      chatId: ChatId;
      reply: Draft;
      sent: Draft;
    },
  ): undefined | { draft: Draft; inBox: boolean } => {
    // By what each says, since one read from the reply's file is named anew.
    const asks = (reply.asks ?? []).filter(
      (ask) =>
        !sent.asks?.some(
          (other) =>
            other.path === ask.path &&
            other.target === ask.target &&
            other.instruction === ask.instruction,
        ),
    );
    const context = (reply.context ?? []).filter(
      (item) => !sent.context?.some((other) => isEqual(other, item)),
    );
    const now = Date.now();
    const draft: Draft = {
      ...(asks.length > 0 && { asks }),
      ...(attached.length > 0 && { attached }),
      chatId,
      ...(context.length > 0 && { context }),
      createdAt: now,
      id: ulid(),
      updatedAt: now,
      words: sent.words.trim() === reply.words.trim() ? "" : reply.words,
    };
    if (!holdsSomething(draft)) {
      return undefined;
    }
    flushWords(chatBoxWordsKey(chatId));
    const inBox = get(chatBoxesAtom)[chatId] === null;
    void set(applyDraftOpsAtom, [{ draft, type: "create" }]);
    if (inBox) {
      set(bindBoxAtom, { chatId, draftId: draft.id });
    }
    return { draft, inBox };
  },
);

/**
 * A reply's send that failed: the reply is the person's again, and back in
 * the box where nothing was typed since, so the words put back there write
 * into it rather than into a copy. One that landed is main's from here.
 */
export const failReplySendAtom = atom(
  null,
  (get, set, { chatId, draftId }: { chatId: ChatId; draftId: string }) => {
    set(releaseDraftAtom, draftId);
    // Words typed since the press, written now, are a reply of their own and
    // take the box; only a box still writing into nothing takes this one back.
    flushWords(chatBoxWordsKey(chatId));
    if (get(chatBoxesAtom)[chatId] === null) {
      set(bindBoxAtom, { chatId, draftId });
    }
  },
);

/**
 * Puts one of a chat's waiting replies in its box. The words the box has now
 * stay with the reply leaving, or become a reply of their own where the box
 * was writing into none. The one picked is stamped now, so a launch, which
 * reads the newest, finds in the box the reply the person last had there.
 *
 * Answers with the reply now in the box, since the composer has to be given
 * its words and what was attached to it.
 */
export const swapInReplyAtom = atom(
  null,
  (
    get,
    set,
    {
      chatId,
      draftId,
      words,
    }: {
      chatId: ChatId;
      draftId: string;
      /** What the box has in it as the swap is asked for. */
      words: string;
    },
  ): Draft | undefined => {
    const drafts = get(draftsAtom);
    const leaving = replyInBox(drafts, get(chatBoxesAtom), chatId);
    if (leaving?.id === draftId) {
      return leaving;
    }
    const picked = repliesOf(drafts, chatId).find(
      (draft) => draft.id === draftId,
    );
    if (picked === undefined) {
      return undefined;
    }
    cancelWords(chatBoxWordsKey(chatId));
    if (leaving === undefined) {
      if (words.trim() !== "") {
        set(makeReplyAtom, { chatId, words });
      }
    } else if (!holdsSomething({ ...leaving, words })) {
      void set(applyDraftOpsAtom, [{ id: leaving.id, type: "remove" }]);
    } else if (leaving.words !== words) {
      // The one leaving keeps the stamp it had: stamped now, it would be the
      // newest and a launch would find it in the box instead of the one picked.
      void set(applyDraftOpsAtom, [
        { id: leaving.id, set: { words }, type: "update" },
      ]);
    }
    void set(applyDraftOpsAtom, [
      { at: Date.now(), id: picked.id, set: {}, type: "update" },
    ]);
    set(bindBoxAtom, { chatId, draftId: picked.id });
    return picked;
  },
);

/**
 * The draft that opened a chat, its message taken back, a new chat's again
 * where the chat has nothing else: no reply waiting, or typed since. Sent from
 * a tab that is not in this window (`isTabHere`), it stays the chat's while
 * any window has a tab on the chat, which removing it would close. Answers
 * whether it is a new chat's, which leaves a chat to remove.
 */
export const takeBackOpeningDraftAtom = atom(
  null,
  (
    get,
    set,
    {
      chatId,
      draftId,
      isTabHere,
    }: { chatId: ChatId; draftId: string; isTabHere: boolean },
  ): boolean => {
    if (
      !isTabHere &&
      get(windowTabsAtom).tabs.some((tab) => chatShownIn(tab) === chatId)
    ) {
      return false;
    }
    const drafts = get(draftsAtom);
    const draft = drafts.find((each) => each.id === draftId);
    if (
      draft === undefined ||
      draft.chatId !== undefined ||
      repliesOf(drafts, chatId).length > 0
    ) {
      return false;
    }
    set(releaseDraftAtom, draftId);
    return true;
  },
);

/**
 * A reply whose message the person's Stop took back, theirs again as it was
 * sent: in the box, where the box is empty (`isBoxEmpty`) and writes into
 * no reply, so the box shows it; else waiting beside the box, so what was
 * typed there since stays as it is. A chat's opening draft taken back into
 * the chat, rather than a new chat of its own, becomes one of its replies.
 * Answers with the reply, and whether the box writes into it.
 */
export const takeBackReplyAtom = atom(
  null,
  (
    get,
    set,
    {
      chatId,
      draftId,
      isBoxEmpty,
    }: { chatId: ChatId; draftId: string; isBoxEmpty: boolean },
  ): undefined | { draft: Draft; inBox: boolean } => {
    const inBox =
      isBoxEmpty &&
      replyInBox(get(draftsAtom), get(chatBoxesAtom), chatId) === undefined;
    void set(applyDraftOpsAtom, [
      { id: draftId, type: "release" },
      { id: draftId, set: { chatId }, type: "update" },
    ]);
    const draft = get(draftsAtom).find((each) => each.id === draftId);
    if (draft === undefined) {
      return undefined;
    }
    if (inBox) {
      set(bindBoxAtom, { chatId, draftId });
    }
    return { draft, inBox };
  },
);

/**
 * Words with no reply of their own given back to the person as one: in the
 * box where it is empty, else waiting beside it, as `takeBackReplyAtom` puts
 * a reply. Answers whether the box writes into it.
 */
export const giveBackWordsAtom = atom(
  null,
  (
    get,
    set,
    {
      chatId,
      isBoxEmpty,
      words,
    }: { chatId: ChatId; isBoxEmpty: boolean; words: string },
  ): boolean => {
    const now = Date.now();
    const draft: Draft = {
      chatId,
      createdAt: now,
      id: ulid(),
      updatedAt: now,
      words,
    };
    const inBox =
      isBoxEmpty &&
      replyInBox(get(draftsAtom), get(chatBoxesAtom), chatId) === undefined;
    void set(applyDraftOpsAtom, [{ draft, type: "create" }]);
    if (inBox) {
      set(bindBoxAtom, { chatId, draftId: draft.id });
    }
    return inBox;
  },
);

import { discardingDraftsAtom } from "@/client/atoms/deleted-chats";
import { draftsAtom, removeDraftAtom } from "@/client/drafts/store";
import { finishBeforeLeaving } from "@/client/lib/before-leaving";
import { isOnItsWay } from "@/shared/drafts";
import { useStore } from "jotai";

import { useStagedAskActions } from "./staged-asks";

/**
 * Deletes drafts with a moment to take it back: each is only hidden
 * (`discardingDraftsAtom`) until the toast offering Undo is gone, or the
 * window goes or the app quits first, since nothing is left to offer Undo
 * then. Whoever asks hides them (`chatsLeft`). `remove` ends the offer, and
 * `keep` takes the delete back: the drafts are not removed from then on, and
 * show again once `ready` settles.
 */
export function useDiscardDrafts() {
  const store = useStore();
  const { returnTo: returnAsks } = useStagedAskActions();
  return (ids: readonly string[]) => {
    const words = new Map(
      store.get(draftsAtom).map((draft) => [draft.id, draft.words]),
    );
    let isSettled = false;
    const show = () => {
      store.set(
        discardingDraftsAtom,
        (current) => new Set([...current].filter((id) => !ids.includes(id))),
      );
    };
    const remove = async () => {
      if (isSettled) {
        return;
      }
      isSettled = true;
      leave();
      // One sent or written in since, in another window or on another
      // computer, stays.
      const going = store
        .get(draftsAtom)
        .filter(
          (draft) =>
            ids.includes(draft.id) &&
            !isOnItsWay(draft) &&
            draft.words === words.get(draft.id),
        );
      const removing = going.map(({ id }) => {
        // What was marked for it goes back to its file's Ask, to be sent another way.
        returnAsks({ draftId: id });
        return store.set(removeDraftAtom, id);
      });
      show();
      await Promise.all(removing);
    };
    const keep = (ready?: Promise<unknown>) => {
      if (isSettled) {
        return;
      }
      isSettled = true;
      leave();
      if (ready === undefined) {
        show();
      } else {
        void ready.then(show, show);
      }
    };
    const leave = finishBeforeLeaving(remove);
    return { keep, remove };
  };
}

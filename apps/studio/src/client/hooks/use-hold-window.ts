import {
  type ChordAnswer,
  windowHoldsAtom,
} from "@/client/atoms/tab-navigation-block";
import { useModalBack } from "@/client/hooks/use-modal-back";
import { useStore } from "jotai";
import { useEffect, useRef } from "react";

/**
 * While `active`, holds the window over the tab behind it, the way anything
 * drawn over the whole window does (a dialog, a draft or a chat grown over
 * the row): the tab chords and history cannot move the tab behind, and back
 * and Cmd+W run `onClose`, the same way out the surface's own Escape and
 * close button take. Leave `onClose` out while the surface cannot be left
 * (a delete under way), and the chords simply wait. Each of `answers` runs
 * on its chord, a close chord's in place of closing. `closeForLink` closes
 * a surface with nothing in it to lose when a link, a file or a notification
 * opens something (`closeHoldsForLink`).
 *
 * Pass `active` when the caller stays mounted while closed (a controlled
 * `<Dialog open={open}>`); components that mount only while open can take
 * the default.
 */
export function useHoldWindow(
  active = true,
  {
    ancestors,
    answers,
    back = true,
    closeForLink,
    key,
    onClose,
  }: {
    ancestors?: readonly object[];
    answers?: readonly ChordAnswer[];
    back?: boolean;
    closeForLink?: () => void;
    key?: object;
    onClose?: () => boolean | void;
  } = {},
) {
  const store = useStore();
  const latest = useRef(onClose);
  const latestAnswers = useRef(answers);
  const latestCloseForLink = useRef(closeForLink);
  const latestAncestors = useRef(ancestors);
  useEffect(() => {
    latest.current = onClose;
    latestAnswers.current = answers;
    latestCloseForLink.current = closeForLink;
    latestAncestors.current = ancestors;
  });
  const canClose = onClose !== undefined;
  const closesForLink = closeForLink !== undefined;
  const chords = answers?.map((each) => each.chord).join(" ") ?? "";
  useEffect(() => {
    if (!active) {
      return;
    }
    const hold = {
      key,
      ancestors: latestAncestors.current,
      ...(chords === ""
        ? {}
        : {
            answers: chords.split(" ").map((chord) => ({
              chord: chord as ChordAnswer["chord"],
              run: () => {
                latestAnswers.current
                  ?.find((each) => each.chord === chord)
                  ?.run();
              },
            })),
          }),
      ...(canClose
        ? {
            close: () => {
              return latest.current?.();
            },
          }
        : {}),
      ...(closesForLink
        ? {
            closeForLink: () => {
              latestCloseForLink.current?.();
            },
          }
        : {}),
    };
    store.set(windowHoldsAtom, (holds) => {
      // A nested dialog can mount before its parent effect registers.
      const child =
        key === undefined
          ? -1
          : holds.findIndex((other) => other.ancestors?.includes(key));
      return child === -1
        ? [...holds, hold]
        : [...holds.slice(0, child), hold, ...holds.slice(child)];
    });
    return () => {
      store.set(windowHoldsAtom, (holds) =>
        holds.filter((other) => other !== hold),
      );
    };
  }, [active, chords, canClose, closesForLink, key, store]);
  useModalBack(
    () => {
      latest.current?.();
    },
    active && canClose && back,
  );
}

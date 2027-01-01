import { isTypingTarget } from "@/client/lib/is-typing-target";
import {
  type FocusEvent,
  type KeyboardEvent,
  useEffect,
  useRef,
  useState,
} from "react";

/** How long a run of arrow presses rests on a link before it opens, so the ones passed over are never loaded. */
const STEP_REST_MS = 150;

/** What a link's row is marked with, for an arrow pressed on a row Tab reached. */
export const LINK_ROW_ATTRIBUTE = "data-link-row";

/**
 * The up and down arrows over a list of links, each opening the next one or
 * the last, as Files' do: a press alone opens at once, and a run of them or
 * a held arrow opens the one it rests on. They work while the list has the
 * keyboard (`listProps`), which a plain click on a row gives it (`noteClick`),
 * and leave every arrow pressed elsewhere alone.
 */
export function useLinkSteps({
  ids,
  onOpen,
  shownId,
}: {
  /** The links in the order the list shows them. */
  ids: readonly string[];
  /** Opens a link as a plain click on its row does. */
  onOpen: (id: string) => void;
  /** The link the tab up shows, where it is one of them. */
  shownId: string | undefined;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const lastStepAt = useRef(Number.NEGATIVE_INFINITY);
  const [picked, setPicked] = useState<{ id: string; isWaiting: boolean }>();
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
    },
    [],
  );
  // A page that went on to another address shows none of them, so the one
  // picked stands for it.
  const currentId =
    picked?.isWaiting === true ? picked.id : (shownId ?? picked?.id);

  const step = (
    id: string,
    { at, isHeld }: { at: number; isHeld: boolean },
  ) => {
    window.clearTimeout(timer.current);
    const isWaiting = isHeld || at - lastStepAt.current <= STEP_REST_MS;
    lastStepAt.current = at;
    setPicked({ id, isWaiting });
    if (!isWaiting) {
      onOpen(id);
      return;
    }
    timer.current = window.setTimeout(() => {
      setPicked({ id, isWaiting: false });
      onOpen(id);
    }, STEP_REST_MS);
  };

  return {
    currentId,
    listProps: {
      // Before the search field, which has no other use for these arrows here.
      onKeyDownCapture: (event: KeyboardEvent<HTMLDivElement>) => {
        const { altKey, ctrlKey, key, metaKey, shiftKey, target } = event;
        const list = event.currentTarget;
        if (
          (key !== "ArrowDown" && key !== "ArrowUp") ||
          altKey ||
          ctrlKey ||
          metaKey ||
          shiftKey ||
          event.nativeEvent.isComposing ||
          // A menu opened from the list is drawn outside it.
          !(target instanceof HTMLElement && list.contains(target))
        ) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        const from =
          target
            .closest(`[${LINK_ROW_ATTRIBUTE}]`)
            ?.getAttribute(LINK_ROW_ATTRIBUTE) ?? currentId;
        const at = from === undefined ? -1 : ids.indexOf(from);
        const next = ids[key === "ArrowDown" ? at + 1 : at - 1];
        if (next === undefined) {
          return;
        }
        if (!isTypingTarget(target)) {
          list.focus({ preventScroll: true });
        }
        step(next, { at: event.timeStamp, isHeld: event.repeat });
      },
      onBlur: (event: FocusEvent<HTMLDivElement>) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          window.clearTimeout(timer.current);
          setPicked(undefined);
        }
      },
      ref: listRef,
      tabIndex: -1,
    },
    /** A plain click on a row: the list takes the keyboard, but never from words being typed. */
    noteClick: (id: string) => {
      window.clearTimeout(timer.current);
      const list = listRef.current;
      const focused = document.activeElement;
      if (
        list === null ||
        (isTypingTarget(focused) && !list.contains(focused))
      ) {
        return;
      }
      if (!isTypingTarget(focused)) {
        list.focus({ preventScroll: true });
      }
      setPicked({ id, isWaiting: false });
    },
    /** The link last opened from here, for the list to keep in view. */
    pickedId: picked?.id,
  };
}

import {
  draftKeyString,
  type PromptDraftKey,
  storedWordsAtom,
  typedWordsAtom,
} from "@/client/atoms/prompt-value";
import { useAtomValue, useSetAtom } from "jotai";
import { type RefObject, useEffect, useEffectEvent, useState } from "react";

import { cancelWords, flushWords, hasWaitingWords } from "./settle-words";

/**
 * The words the editor shows, which reach the draft a beat after they are
 * typed. The editor reads its text once, at mount, from what the draft has,
 * and every edit after that comes back through `setValue`; a composer moved
 * onto another draft starts again from that one's. `items` is what the
 * composer has besides its words.
 */
export function useComposerWords(
  draftKey: PromptDraftKey,
  editor: RefObject<null | { setValue: (words: string) => void }>,
  items?: RefObject<readonly unknown[]>,
) {
  const keyed = draftKeyString(draftKey);
  const storedWords = useAtomValue(storedWordsAtom(draftKey));
  const typeWords = useSetAtom(typedWordsAtom);
  const [shown, setShown] = useState({ key: keyed, words: storedWords });
  if (shown.key !== keyed) {
    setShown({ key: keyed, words: storedWords });
  }
  const value = shown.key === keyed ? shown.words : storedWords;
  const setValue = (words: string) => {
    setShown({ key: keyed, words });
    // Back to what the draft has, which is also how words from another window
    // come in: nothing to write, and what was waiting to be is out of date.
    if (words === storedWords) {
      cancelWords(keyed);
    } else {
      typeWords({ items, key: draftKey, words });
    }
  };
  // A composer going, or moving onto another draft, writes what it was
  // typed into at once: the next one to show that draft starts from it.
  useEffect(
    () => () => {
      flushWords(keyed);
    },
    [keyed],
  );
  // The draft changed elsewhere (the same box in another window, another
  // device, an edit of its file): its words come in here, unless this
  // composer has words of its own on their way, which are newer. A chat's
  // box emptied down to spaces writes into no reply (`keepChatBoxAtom`), so
  // a draft with no words is then this box's own write.
  const takeStoredWords = useEffectEvent((words: string) => {
    const isOwnEmptying = words === "" && value.trim() === "";
    if (words !== value && !isOwnEmptying && !hasWaitingWords(keyed)) {
      editor.current?.setValue(words);
    }
  });
  useEffect(() => {
    // Only as the draft changes: typing here reaches it a beat after `value`.
    takeStoredWords(storedWords);
  }, [storedWords]);
  return { setValue, value };
}

import { appendToPromptAtom } from "@/client/atoms/prompt-value";
import { atom, useAtomValue, useSetAtom } from "jotai";
import { selectAtom } from "jotai/utils";
import { isEqual } from "radashi";
import { useContext, useMemo } from "react";

import { GroupTabContext } from "./group-tab";
import { composerBeside } from "./staged-asks";
import { useTabsAtom } from "./window-tabs";

const NO_BOX = atom(undefined);

/**
 * Add to Chat for a file shown in a tab of its own or listed in one: puts its
 * path in the reply box up across from the tab (`composerBeside`), at the
 * caret. Undefined where no chat is up there.
 */
export function useAddToChatBeside(): ((path: string) => void) | undefined {
  const tabId = useContext(GroupTabContext)?.id;
  const tabs = useTabsAtom();
  const box = useAtomValue(
    useMemo(
      () =>
        tabId === undefined
          ? NO_BOX
          : selectAtom(tabs, (state) => composerBeside(state, tabId), isEqual),
      [tabId, tabs],
    ),
  );
  const appendToPrompt = useSetAtom(appendToPromptAtom);
  return (
    box &&
    ((path) => {
      appendToPrompt({ key: box, update: path });
    })
  );
}

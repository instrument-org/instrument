import { draftsAtom } from "@/client/drafts/store";
import { keptAtom } from "@/client/lib/kept-state";
import { type Draft, isOnItsWay } from "@/shared/drafts";
import { atom, useAtomValue, useSetAtom } from "jotai";
import { useEffect } from "react";

/**
 * The project whose well shows the starter note, by id, the same in every
 * window on this computer; "" for none. Set as a window lists Getting
 * started's groups (`listGettingStarted`), and emptied for good when the
 * person closes the note or sends a first chat in the project.
 */
export const starterNoteAtom = keptAtom<string>(
  "layout",
  "starter-note.v1",
  "",
);

/** Whether a chat filed under the project has been sent: a draft of it is on its way. */
function isSentInProject(drafts: readonly Draft[], project: string): boolean {
  return drafts.some(
    (draft) => draft.projectId === project && isOnItsWay(draft),
  );
}

const starterNoteDoneAtom = atom((get) => {
  const project = get(starterNoteAtom);
  return project !== "" && isSentInProject(get(draftsAtom), project);
});

/**
 * Takes the starter note away once a first chat is sent in its project,
 * whether or not the sidebar is open to show it.
 */
export function useStarterNoteUpkeep() {
  const isDone = useAtomValue(starterNoteDoneAtom);
  const setProject = useSetAtom(starterNoteAtom);
  useEffect(() => {
    if (isDone) {
      setProject("");
    }
  }, [isDone, setProject]);
}

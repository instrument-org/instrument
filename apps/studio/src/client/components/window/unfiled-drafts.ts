import { draftsAtom, updateDraftAtom } from "@/client/drafts/store";
import { isOnItsWay } from "@/shared/drafts";
import { atom, useStore } from "jotai";
import { omit } from "radashi";
import { useEffect } from "react";

import { type Project } from "./chats";
import { liveProject } from "./project-wells";

/**
 * The drafts this window took out of a project because it was deleted, each
 * with that project's id, so they are filed under it again once the
 * delete is undone.
 */
const unfiledDraftsAtom = atom<Record<string, string>>({});

/** Takes a draft out of its deleted project, to go back in if the project does. */
export const unfileDraftAtom = atom(
  null,
  (get, set, { id, projectId }: { id: string; projectId: string }) => {
    set(updateDraftAtom, {
      id,
      update: ({ projectId: _was, ...draft }) => draft,
    });
    set(unfiledDraftsAtom, { ...get(unfiledDraftsAtom), [id]: projectId });
  },
);

/** Lets go of the drafts since thrown away, or filed under another project. */
const forgetFiledElsewhereAtom = atom(null, (get, set) => {
  const unfiled = get(unfiledDraftsAtom);
  const drafts = get(draftsAtom);
  const gone = Object.keys(unfiled).filter((id) => {
    const draft = drafts.find((entry) => entry.id === id);
    return (
      draft === undefined ||
      (draft.projectId !== undefined && draft.projectId !== unfiled[id])
    );
  });
  if (gone.length > 0) {
    set(unfiledDraftsAtom, omit(unfiled, gone));
  }
});

/** Files each draft under its project again once `projects` has it back. */
const refileDraftsAtom = atom(
  null,
  (get, set, projects: readonly Project[]) => {
    for (const [id, was] of Object.entries(get(unfiledDraftsAtom))) {
      const projectId = liveProject(was, projects)?.id;
      if (projectId === undefined) {
        continue;
      }
      set(unfiledDraftsAtom, omit(get(unfiledDraftsAtom), [id]));
      const draft = get(draftsAtom).find((entry) => entry.id === id);
      if (draft && draft.projectId === undefined && !isOnItsWay(draft)) {
        set(updateDraftAtom, {
          id,
          update: (current) => ({ ...current, projectId }),
        });
      }
    }
  },
);

/**
 * Files the drafts a project's deletion took out of it under it again when
 * the project comes back, by an Undo in any window: a draft filed elsewhere
 * since, or sent, stays as it is.
 */
export function useRefileDrafts(projects: readonly Project[] | undefined) {
  const store = useStore();
  useEffect(
    () =>
      store.sub(draftsAtom, () => {
        store.set(forgetFiledElsewhereAtom);
      }),
    [store],
  );
  useEffect(() => {
    if (projects) {
      store.set(refileDraftsAtom, projects);
    }
  }, [projects, store]);
}

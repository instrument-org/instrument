import {
  createDraftAtom,
  draftsAtom,
  resetDrafts,
  updateDraftAtom,
} from "@/client/drafts/store";
import { renderWithProviders } from "@/tests/render";
import { act } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import { type Project } from "./chats";
import { unfileDraftAtom, useRefileDrafts } from "./unfiled-drafts";

const GARDEN: Project = { created: new Date(1), id: "garden", name: "Garden" };
const DELETED = [{ ...GARDEN, retired: true as const }];

function Window({ projects }: { projects: readonly Project[] }) {
  useRefileDrafts(projects);
  return null;
}

afterEach(() => {
  resetDrafts();
});

it("leaves a draft taken out of the project the person picked since as it is", () => {
  const { rerender, store } = renderWithProviders(
    <Window projects={DELETED} />,
  );
  const pick = (projectId: string | undefined) => {
    act(() => {
      store.set(updateDraftAtom, {
        id: "roses",
        update: ({ projectId: _was, ...draft }) => ({
          ...draft,
          ...(projectId === undefined ? {} : { projectId }),
        }),
      });
    });
  };
  act(() => {
    store.set(createDraftAtom, {
      createdAt: 1,
      id: "roses",
      projectId: "garden",
      updatedAt: 1,
      words: "Roses",
    });
    store.set(unfileDraftAtom, { id: "roses", projectId: "garden" });
  });
  pick("travel");
  pick(undefined);

  rerender(<Window projects={[GARDEN]} />);
  expect(store.get(draftsAtom)).toMatchObject([
    { id: "roses", words: "Roses" },
  ]);
  expect(store.get(draftsAtom)[0]?.projectId).toBeUndefined();
});

import { type Draft } from "@/shared/drafts";
import { renderHook } from "@testing-library/react";
import { expect, it } from "vitest";

import { useListedDrafts } from "./use-listed-drafts";

it("lists a draft a link filled in only once the person wrote in it", () => {
  const link = (id: string, words: string): Draft => ({
    createdAt: 0,
    id,
    prefilled: "Add this skill",
    updatedAt: 0,
    words,
  });
  const { result } = renderHook(() =>
    useListedDrafts({
      discardingIds: new Set(),
      drafts: [
        link("untouched", "Add this skill"),
        link("edited", "Add this skill to my work"),
      ],
      listedChats: new Set(),
      startingIds: new Set(),
      tabs: [],
    }),
  );
  expect(result.current.map((draft) => draft.id)).toEqual(["edited"]);
});

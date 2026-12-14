import {
  applyDraftOpsAtom,
  claimDraftAtom,
  resetDrafts,
} from "@/client/drafts/store";
import { type Draft } from "@/shared/drafts";
import { renderHook, waitFor } from "@testing-library/react";
import { type ChatId } from "@instrument-org/workspace/client";
import { createStore, Provider } from "jotai";
import { type ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { starterNoteAtom, useStarterNoteUpkeep } from "./starter-note";

const CHAT = "2026-12-13-plan-a-weekend-away" as ChatId;

const draft = (id: string, projectId: string): Draft => ({
  createdAt: 1,
  id,
  projectId,
  projectSource: "chosen",
  updatedAt: 1,
  words: "Plan me a weekend away",
});

function watched() {
  const store = createStore();
  store.set(starterNoteAtom, "starter");
  void store.set(applyDraftOpsAtom, [
    { draft: draft("in", "starter"), type: "create" },
    { draft: draft("out", "other"), type: "create" },
  ]);
  renderHook(
    () => {
      useStarterNoteUpkeep();
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <Provider store={store}>{children}</Provider>
      ),
    },
  );
  return store;
}

afterEach(() => {
  resetDrafts();
});

describe("the starter note", () => {
  it("stays while the project's drafts wait, and through a send in another project", async () => {
    const store = watched();
    void store.set(claimDraftAtom, { chatId: CHAT, id: "out", words: "Hi" });
    // A turn of the event loop, in which a wrong upkeep would have emptied it.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(store.get(starterNoteAtom)).toBe("starter");
  });

  it("goes once a chat is sent in its project", async () => {
    const store = watched();
    void store.set(claimDraftAtom, { chatId: CHAT, id: "in", words: "Hi" });
    await waitFor(() => {
      expect(store.get(starterNoteAtom)).toBe("");
    });
  });
});

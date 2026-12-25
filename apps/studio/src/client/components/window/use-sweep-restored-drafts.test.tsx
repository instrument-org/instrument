import { applyDraftOpsAtom, draftsAtom } from "@/client/drafts/store";
import { type Draft } from "@/shared/drafts";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { renderHook, waitFor } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { type ReactNode } from "react";
import { expect, it, vi } from "vitest";

import { useSweepRestoredDrafts } from "./use-sweep-restored-drafts";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      call: (route) =>
        route === "window.takeLaunchSweep" ? Promise.resolve(true) : undefined,
    },
  ),
}));

it("takes an empty draft away at launch and leaves one whose send a crash cut short", async () => {
  const empty: Draft = { createdAt: 0, id: "empty", updatedAt: 0, words: "" };
  const cutShort: Draft = {
    ...empty,
    id: "cut-short",
    send: {
      chatId: ChatIdSchema.parse("2026-12-01-trip-plans-7k3q"),
      stage: "sending",
    },
    words: "Plan a picnic",
  };
  const store = createStore();
  await store.set(applyDraftOpsAtom, [
    { draft: empty, type: "create" },
    { draft: cutShort, type: "create" },
  ]);

  renderHook(() => useSweepRestoredDrafts([empty, cutShort]), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    ),
  });

  await waitFor(() => {
    expect(store.get(draftsAtom).some(({ id }) => id === "empty")).toBe(false);
  });
  expect(store.get(draftsAtom).map(({ id }) => id)).toEqual(["cut-short"]);
});

import { removeDraftAtom, applyDraftOpsAtom } from "@/client/drafts/store";
import { toast } from "@/client/lib/toast";
import { isToastButton } from "@/client/lib/toast-list";
import { type Draft } from "@/shared/drafts";
import { TabIdSchema, type TabsModel } from "@/shared/tabs";
import { newChatHref } from "@/shared/window/window-href";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { type MouseEvent, type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";

import { useDraftSavedToast } from "./use-draft-saved-toast";

const kept = vi.hoisted(() => ({
  dismissals: {} as Record<string, unknown>,
  set: [] as unknown[],
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      mutate: (route, input) => {
        if (route === "workspace.dismissals.set") {
          kept.set.push(input);
        }
        return {};
      },
      query: (route) =>
        route === "workspace.dismissals.live.list"
          ? kept.dismissals
          : undefined,
    },
  ),
}));

vi.mock("@/client/lib/toast", () => ({ toast: vi.fn() }));

// `as`: Reopen reads nothing of the press.
const fakePress = {} as MouseEvent<HTMLButtonElement>;

const DRAFT: Draft = {
  createdAt: 0,
  id: "draft-1",
  updatedAt: 0,
  words: "Plan a picnic",
};

const closedWith = (
  draft: string,
  namedForDraft?: string,
): TabsModel["recentlyClosed"][number] => ({
  groupTabs: [
    { group: "a", href: newChatHref(draft), id: "a1", kind: "screen" },
  ],
  id: TabIdSchema.parse(`closed-${draft}`),
  ...(namedForDraft === undefined ? {} : { namedForDraft }),
  pathname: "/",
});

async function windowWith(draft: Draft) {
  const store = createStore();
  const reopenClosed = vi.fn();
  await store.set(applyDraftOpsAtom, [{ draft, type: "create" }]);
  const client = new QueryClient();
  const { result } = renderHook(() => useDraftSavedToast({ reopenClosed }), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>
        <Provider store={store}>{children}</Provider>
      </QueryClientProvider>
    ),
  });
  await waitFor(() => {
    expect(client.isFetching()).toBe(0);
    expect(client.getQueryCache().getAll()[0]?.state.data).toBeDefined();
  });
  return {
    close: (entry: TabsModel["recentlyClosed"][number]) => {
      act(() => {
        result.current([entry]);
      });
    },
    done: () => store.set(removeDraftAtom, draft.id),
    reopenClosed,
  };
}

beforeEach(() => {
  kept.dismissals = {};
  kept.set = [];
  vi.mocked(toast).mockClear();
});

it("says a draft was saved for the first close alone, and Reopen brings that one back", async () => {
  const window = await windowWith(DRAFT);
  window.close(closedWith("gone"));
  expect(toast).not.toHaveBeenCalled();
  window.close(closedWith(DRAFT.id));
  window.close(closedWith(DRAFT.id));
  expect(toast).toHaveBeenCalledTimes(1);
  const options = vi.mocked(toast).mock.calls[0]?.[1];
  expect(options?.line).toBe("Plan a picnic");
  const action = options?.action;
  if (!isToastButton(action)) {
    throw new Error("The toast has no button");
  }
  action.onClick(fakePress);
  expect(window.reopenClosed).toHaveBeenCalledWith("closed-draft-1");
  await waitFor(() => {
    expect(kept.set).toHaveLength(1);
  });
  await window.done();
});

it("says nothing once told on any computer", async () => {
  kept.dismissals = { "draft-saved": { at: 1 } };
  const window = await windowWith(DRAFT);
  window.close(closedWith(DRAFT.id));
  expect(toast).not.toHaveBeenCalled();
  await window.done();
});

it("keeps the one telling for the person's own words, not a draft its group was made with", async () => {
  const window = await windowWith(DRAFT);
  window.close(closedWith(DRAFT.id, DRAFT.id));
  expect(toast).not.toHaveBeenCalled();
  window.close(closedWith(DRAFT.id));
  expect(toast).toHaveBeenCalledTimes(1);
  await window.done();
});

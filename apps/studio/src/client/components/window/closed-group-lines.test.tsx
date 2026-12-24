import { applyDraftOpsAtom, removeDraftAtom } from "@/client/drafts/store";
import { newChatHref } from "@/shared/window/window-href";
import { type WindowTab } from "@/shared/window/window-tab";
import { renderWithDefaultStore } from "@/tests/render";
import { act, screen } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { expect, it, vi } from "vitest";

import { ClosedGroupLines } from "./closed-group-lines";

// Every query stays pending, and nothing is called.
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));

it("names a closed draft by its words and marks it, until the draft is gone", async () => {
  const store = getDefaultStore();
  await store.set(applyDraftOpsAtom, [
    {
      draft: {
        createdAt: 0,
        id: "draft-1",
        updatedAt: 0,
        words: "Plan a picnic",
      },
      type: "create",
    },
  ]);
  const tab: WindowTab = {
    group: "group:a",
    href: newChatHref("draft-1"),
    id: "screen-1",
    kind: "screen",
  };
  renderWithDefaultStore(
    <ClosedGroupLines
      chatTitles={new Map()}
      sides={[{ tabs: [tab], up: tab }]}
    />,
  );
  expect(screen.getByText("Plan a picnic")).toBeTruthy();
  expect(screen.getByText("Draft")).toBeTruthy();
  await act(() => store.set(removeDraftAtom, "draft-1"));
  expect(screen.queryByText("Draft")).toBeNull();
  expect(screen.getByText("New Tab")).toBeTruthy();
});

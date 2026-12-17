import { type WindowTab } from "@/shared/window/window-tab";
import { fileHref } from "@/shared/computer-href";
import { sharedQueryClient } from "@/client/lib/tab-router";
import { rpcClient } from "@/client/rpc/client";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useGroupTabRouters } from "./use-group-tab-routers";

function screenTab(id: string, href: string): WindowTab {
  return { href, id, kind: "screen" };
}

/** The query key of the download a file tab's loader asks for. */
function downloadKey(path: string) {
  return rpcClient.files.downloadFromCloud.queryOptions({ input: { path } })
    .queryKey;
}

function spyOnPrefetch() {
  return vi.spyOn(sharedQueryClient, "prefetchQuery").mockResolvedValue();
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useGroupTabRouters", () => {
  it("preloads a file tab opened after the window first draws, and none it brought back", async () => {
    const prefetch = spyOnPrefetch();
    const restored = screenTab("restored", fileHref("/Users/sam/old.png"));
    const { rerender, unmount } = renderHook(
      ({ tabs }) => {
        useGroupTabRouters(tabs, () => undefined);
      },
      { initialProps: { tabs: [restored] } },
    );

    rerender({
      tabs: [
        restored,
        screenTab("opened", fileHref("/Users/sam/new.png")),
        screenTab("list", "/chat-list"),
      ],
    });

    await waitFor(() => {
      expect(prefetch.mock.calls.map(([options]) => options.queryKey)).toEqual([
        downloadKey("/Users/sam/new.png"),
      ]);
    });
    unmount();
  });
});

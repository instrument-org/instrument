import { type WindowTab } from "@/shared/window/window-tab";
import { fileHref, folderHref } from "@/shared/computer-href";
import { getGroupTabRouter } from "@/client/lib/group-tab-router-registry";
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

  it("steps a tab standing elsewhere back to a folder by the name it was given meanwhile", () => {
    spyOnPrefetch();
    const at = folderHref("/Users/sam/Music");
    const tab = (folder: string): WindowTab => ({
      history: { entries: [folderHref(folder), at], index: 1 },
      href: at,
      id: "elsewhere",
      kind: "screen",
    });
    const { rerender, unmount } = renderHook(
      ({ tabs }) => {
        useGroupTabRouters(tabs, () => undefined);
      },
      { initialProps: { tabs: [tab("/Users/sam/Trips")] } },
    );
    const router = getGroupTabRouter("elsewhere");
    rerender({ tabs: [tab("/Users/sam/Travel")] });
    router?.history.back();
    expect(router?.history.location.href).toBe(folderHref("/Users/sam/Travel"));
    expect(getGroupTabRouter("elsewhere")).toBe(router);
    unmount();
  });
});

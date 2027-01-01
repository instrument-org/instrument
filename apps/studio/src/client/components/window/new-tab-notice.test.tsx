import { clearKeptState } from "@/client/lib/kept-state";
import { renderWithProviders } from "@/tests/render";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { NewTabNoticeRow, useNewTabNotice } from "./new-tab-notice";

const served = vi.hoisted(() => ({
  calls: [] as [string, unknown][],
  disk: null as null | Record<string, unknown>,
  memories: 0,
  text: "",
  weekly: null as null | { archived?: boolean; paused: boolean },
}));
const IMPORT = ChatIdSchema.parse("import");

vi.mock("./chat-list-query", () => ({
  chatListOptions: () => ({
    queryFn: () =>
      served.weekly
        ? [
            {
              archived: served.weekly.archived,
              id: "update-memories-weekly",
              schedule: { paused: served.weekly.paused },
            },
          ]
        : [],
    queryKey: ["chat-list"],
  }),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {
      notices: {
        dismiss: {
          call: (input: unknown) => {
            served.calls.push(["dismiss", input]);
            return Promise.resolve();
          },
        },
      },
    },
    {
      mutate: (route, input) => {
        served.calls.push([route, input]);
        return null;
      },
      query: (route) =>
        route === "notices.live.newTabDisk"
          ? served.disk
          : route === "workspace.memory.live.list"
            ? {
                cleanUpSince: 0,
                memories: Array.from({ length: served.memories }, (_, at) => ({
                  at: at + 1,
                  chat: IMPORT,
                  name: `m${at}`,
                  path: `/m/${at}.md`,
                  text: served.text,
                })),
              }
            : null,
    },
  ),
}));

const FILLING = {
  body: "18 GB of 494 GB is free, down from 61 GB a month ago.",
  id: "disk-filling",
  isInHelp: false,
  prompt: "My disk is filling up.",
  title: "Your disk is filling up",
};
const onAsk = vi.fn();

function NewTab() {
  const notice = useNewTabNotice({ enabled: true });
  return notice ? (
    <NewTabNoticeRow notice={notice} onAsk={onAsk} />
  ) : (
    <p>nothing</p>
  );
}

const shown = () => screen.queryByRole("group")?.getAttribute("aria-label");
const openNewTab = () => {
  const { unmount } = renderWithProviders(<NewTab />);
  return unmount;
};

beforeEach(() => {
  clearKeptState();
  onAsk.mockClear();
  served.calls = [];
  served.disk = FILLING;
  served.memories = 30;
  served.text = "";
  served.weekly = null;
});

it("shows the disk first, and memories in the next new tab once it is closed", async () => {
  const closeTab = openNewTab();
  await waitFor(() => {
    expect(shown()).toBe("Your disk is filling up");
  });
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(shown()).toBeUndefined();
  closeTab();

  openNewTab();
  await waitFor(() => {
    expect(shown()).toBe("Clean up memories");
  });
  fireEvent.click(screen.getByRole("button", { name: "Clean up" }));
  expect(onAsk).toHaveBeenCalledWith(
    expect.stringContaining("Clean up my memories."),
  );
  // Counted from ahead of now, so what the clean-up saves isn't new.
  await waitFor(() => {
    expect(served.calls).toEqual([
      ["workspace.memory.setCleanUpSince", { since: expect.any(Number) }],
    ]);
  });
});

it("writes the disk's request and rests, though a disk that gets worse shows again", async () => {
  served.memories = 0;
  const closeTab = openNewTab();
  fireEvent.click(await screen.findByRole("button", { name: "Free up space" }));
  expect(onAsk).toHaveBeenCalledWith("My disk is filling up.");
  expect(shown()).toBeUndefined();
  closeTab();

  served.disk = {
    ...FILLING,
    id: "disk-low-1",
    isInHelp: true,
    title: "Your disk is almost full",
  };
  openNewTab();
  await waitFor(() => {
    expect(shown()).toBe("Your disk is almost full");
  });
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  // Help's card about the same disk goes with it.
  expect(served.calls).toEqual([["dismiss", { id: "disk-low-1" }]]);
});

it("leaves memories to the weekly Update memories chat while it is on", async () => {
  served.disk = null;
  served.weekly = { paused: true };
  const closeTab = openNewTab();
  await waitFor(() => {
    expect(shown()).toBe("Clean up memories");
  });
  closeTab();

  served.weekly = { paused: false };
  const { queryClient } = renderWithProviders(<NewTab />);
  await waitFor(() => {
    expect(queryClient.isFetching()).toBe(0);
    expect(queryClient.getQueryData(["chat-list"])).toHaveLength(1);
  });
  expect(shown()).toBeUndefined();
});

it("offers to clean up more memories than a chat is told in full, though they update weekly", async () => {
  served.disk = null;
  served.weekly = { paused: false };
  served.text = "a".repeat(1500);
  openNewTab();
  await waitFor(() => {
    expect(shown()).toBe("Make older memories easier to find");
  });
});

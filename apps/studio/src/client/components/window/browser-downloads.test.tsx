import { rpcClient } from "@/client/rpc/client";
import { act, fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { renderWithProviders } from "../../../tests/render";
import { BrowserDownloadsButton } from "./browser-downloads";

describe("BrowserDownloadsButton", () => {
  it.each([
    // A backslash is a character a name can hold on a Mac or Linux.
    ["/Users/sam/Downloads/a\\b.txt", "a\\b.txt"],
    ["C:\\Users\\sam\\Downloads\\report.pdf", "report.pdf"],
  ])("lists the file saved at %s as %s", async (path, name) => {
    const { queryClient } = renderWithProviders(
      <BrowserDownloadsButton surfaceRef={{ current: null }} targetId="tab" />,
    );
    queryClient.setQueryData(
      rpcClient.browser.live.downloads.experimental_liveOptions().queryKey,
      [
        {
          canResume: false,
          exists: true,
          filename: "download",
          id: "download-1",
          needsSpace: false,
          path,
          paused: false,
          receivedBytes: 1,
          startedAt: 0,
          state: "completed",
          totalBytes: 1,
          url: "https://example.com/download",
        },
      ],
    );

    fireEvent.click(await screen.findByRole("button"));

    expect(await screen.findByText(name)).toBeDefined();
  });
});

describe("a download's Try again", () => {
  it.each([
    ["failed", "https://example.com/a.zip", true],
    ["canceled", "https://example.com/a.zip", true],
    ["completed", "https://example.com/a.zip", false],
    ["failed", "blob:https://example.com/1", false],
  ] as const)("on a %s download of %s shows: %s", async (state, url, shown) => {
    const { queryClient } = renderWithProviders(
      <BrowserDownloadsButton surfaceRef={{ current: null }} targetId="tab" />,
    );
    queryClient.setQueryData(
      rpcClient.browser.live.downloads.experimental_liveOptions().queryKey,
      [
        {
          canResume: false,
          exists: false,
          filename: "a.zip",
          id: "download-1",
          needsSpace: false,
          path: null,
          paused: false,
          receivedBytes: 0,
          startedAt: 0,
          state,
          totalBytes: 0,
          url,
        },
      ],
    );

    fireEvent.click(await screen.findByRole("button"));
    await screen.findByText("a.zip");

    expect(screen.queryByLabelText("Try again") !== null).toBe(shown);
  });
});

describe("a running download's Pause and Resume", () => {
  it.each([
    // Chromium can resume a paused download and one the network dropped.
    { canResume: false, paused: false, shows: "Pause", state: "progressing" },
    { canResume: true, paused: true, shows: "Resume", state: "progressing" },
    { canResume: true, paused: false, shows: "Resume", state: "interrupted" },
    { canResume: false, paused: false, shows: null, state: "interrupted" },
  ] as const)(
    "a $state download, paused: $paused, shows $shows",
    async ({ canResume, paused, shows, state }) => {
      const { queryClient } = renderWithProviders(
        <BrowserDownloadsButton
          surfaceRef={{ current: null }}
          targetId="tab"
        />,
      );
      queryClient.setQueryData(
        rpcClient.browser.live.downloads.experimental_liveOptions().queryKey,
        [
          {
            canResume,
            exists: false,
            filename: "a.zip",
            id: "download-1",
            needsSpace: false,
            path: "/Users/mac-user/Downloads/a.zip",
            paused,
            receivedBytes: 512,
            startedAt: 0,
            state,
            totalBytes: 1024,
            url: "https://example.com/a.zip",
          },
        ],
      );

      fireEvent.click(await screen.findByRole("button"));
      await screen.findByText("a.zip");

      expect(
        ["Pause", "Resume"].filter(
          (label) => screen.queryByLabelText(label) !== null,
        ),
      ).toEqual(shows === null ? [] : [shows]);
    },
  );
});

describe("an interrupted download", () => {
  it.each([
    [true, "Not enough disk space"],
    [false, "Waiting for connection"],
  ])("with too little disk space: %s, says %s", async (needsSpace, line) => {
    const { queryClient } = renderWithProviders(
      <BrowserDownloadsButton surfaceRef={{ current: null }} targetId="tab" />,
    );
    queryClient.setQueryData(
      rpcClient.browser.live.downloads.experimental_liveOptions().queryKey,
      [
        {
          canResume: true,
          exists: false,
          filename: "a.zip",
          id: "download-1",
          needsSpace,
          path: "/Users/mac-user/Downloads/a.zip",
          paused: false,
          receivedBytes: 512,
          startedAt: 0,
          state: "interrupted",
          totalBytes: 1024,
          url: "https://example.com/a.zip",
        },
      ],
    );

    fireEvent.click(await screen.findByRole("button"));

    expect(await screen.findByText(line)).toBeDefined();
  });
});

describe("a download's right-click menu", () => {
  it("offers what the row's buttons do, and the link it came from", async () => {
    const { queryClient } = renderWithProviders(
      <BrowserDownloadsButton surfaceRef={{ current: null }} targetId="tab" />,
    );
    queryClient.setQueryData(
      rpcClient.browser.live.downloads.experimental_liveOptions().queryKey,
      [
        {
          canResume: false,
          exists: true,
          filename: "report.pdf",
          id: "download-1",
          needsSpace: false,
          path: "/Users/mac-user/Downloads/report.pdf",
          paused: false,
          receivedBytes: 1,
          startedAt: 0,
          state: "completed",
          totalBytes: 1,
          url: "https://example.com/report.pdf",
        },
      ],
    );

    fireEvent.click(await screen.findByRole("button"));
    fireEvent.contextMenu(await screen.findByText("report.pdf"));

    expect(
      (await screen.findAllByRole("menuitem")).map((item) => item.textContent),
    ).toMatchInlineSnapshot(`
      [
        "Open",
        "Show in Finder",
        "Copy Link",
        "Remove from List",
      ]
    `);
  });
});

describe("the button's room in the row", () => {
  it.each([
    ["eases open for the first download", true],
    ["is there at once when the list already had one", false],
  ])("%s", async (_, startsEmpty) => {
    // jsdom has no Web Animations.
    const animate = vi.fn();
    HTMLElement.prototype.animate = animate;
    onTestFinished(() => {
      Reflect.deleteProperty(HTMLElement.prototype, "animate");
    });
    const { queryKey } =
      rpcClient.browser.live.downloads.experimental_liveOptions();
    const { queryClient, rerender } = renderWithProviders(<div />);
    if (startsEmpty) {
      queryClient.setQueryData(queryKey, []);
    }
    rerender(
      <BrowserDownloadsButton surfaceRef={{ current: null }} targetId="tab" />,
    );
    act(() => {
      queryClient.setQueryData(queryKey, [
        {
          canResume: false,
          exists: true,
          filename: "orders.csv",
          id: "download-1",
          needsSpace: false,
          path: "/Users/sam/Downloads/orders.csv",
          paused: false,
          receivedBytes: 1,
          startedAt: 0,
          state: "completed",
          totalBytes: 1,
          url: "https://example.com/orders.csv",
        },
      ]);
    });
    await screen.findByRole("button");
    expect(animate).toHaveBeenCalledTimes(startsEmpty ? 1 : 0);
  });
});

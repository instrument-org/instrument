import { rpcClient } from "@/client/rpc/client";
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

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
          exists: true,
          filename: "download",
          id: "download-1",
          path,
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
          exists: false,
          filename: "a.zip",
          id: "download-1",
          path: null,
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

describe("a download's right-click menu", () => {
  it("offers what the row's buttons do, and the link it came from", async () => {
    const { queryClient } = renderWithProviders(
      <BrowserDownloadsButton surfaceRef={{ current: null }} targetId="tab" />,
    );
    queryClient.setQueryData(
      rpcClient.browser.live.downloads.experimental_liveOptions().queryKey,
      [
        {
          exists: true,
          filename: "report.pdf",
          id: "download-1",
          path: "/Users/mac-user/Downloads/report.pdf",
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

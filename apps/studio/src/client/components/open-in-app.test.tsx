import { renderWithProviders } from "@/tests/render";
import { skipToken } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OpenInAppMenuItems } from "./open-in-app";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import { dropdownMenuComponents } from "./ui/menu-components";

const {
  browserTarget,
  fileCandidates,
  fileTarget,
  openExternalLink,
  openFileWith,
  openPath,
} = vi.hoisted(() => ({
  browserTarget: vi.fn<() => Promise<unknown>>(),
  fileCandidates: vi.fn<() => Promise<unknown>>(),
  fileTarget:
    vi.fn<
      (context: {
        queryKey: readonly [string, { filePath: string }];
      }) => Promise<unknown>
    >(),
  openExternalLink: vi.fn(),
  openFileWith: vi.fn(),
  openPath: vi.fn(),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    utils: {
      browserOpenTarget: {
        queryOptions: ({ enabled, ...rest }: { enabled: boolean }) => ({
          ...rest,
          enabled,
          queryFn: browserTarget,
          queryKey: ["browserOpenTarget"],
        }),
      },
      fileManagerApp: {
        queryOptions: () => ({ queryFn: skipToken, queryKey: ["fileManager"] }),
      },
      fileOpenCandidates: {
        queryOptions: ({ input, ...rest }: { input: unknown }) => ({
          ...rest,
          queryFn: input === skipToken ? skipToken : fileCandidates,
          queryKey: ["candidates", input],
        }),
      },
      fileOpenTarget: {
        queryOptions: ({ input, ...rest }: { input: unknown }) => ({
          ...rest,
          queryFn: input === skipToken ? skipToken : fileTarget,
          queryKey: ["fileOpenTarget", input],
        }),
      },
      openExternalLink: {
        mutationOptions: (options: object) => ({
          ...options,
          mutationFn: openExternalLink,
        }),
      },
      openFileWith: {
        mutationOptions: (options: object) => ({
          ...options,
          mutationFn: openFileWith,
        }),
      },
      openPath: {
        mutationOptions: (options: object) => ({
          ...options,
          mutationFn: openPath,
        }),
      },
    },
  }),
}));

beforeEach(() => {
  browserTarget.mockReset();
  fileCandidates.mockReset();
  fileTarget.mockReset();
  openExternalLink.mockReset();
  openFileWith.mockReset();
  openPath.mockReset();
});

afterEach(() => {
  onPlatform("darwin");
});

/** The platform `isMacOS()` reads, for the length of one test. */
function onPlatform(platform: string) {
  Object.defineProperty(window, "electron", {
    configurable: true,
    value: { process: { platform } },
  });
}

describe("OpenInAppMenuItems", () => {
  it("leads with the app the file opens in, then Open With", async () => {
    fileTarget.mockResolvedValue({
      appName: "Preview",
      iconUrl: "instrument-icon://preview.png",
    });
    renderWithProviders(
      <DropdownMenu open>
        <DropdownMenuTrigger>More</DropdownMenuTrigger>
        <DropdownMenuContent>
          <OpenInAppMenuItems
            menuComponents={dropdownMenuComponents}
            target={{ hostPath: "/Users/casey/report.pdf" }}
          />
        </DropdownMenuContent>
      </DropdownMenu>,
    );

    // Held empty while the app is looked up, never named as some other app.
    expect(screen.getAllByRole("menuitem")[0]?.textContent).toBe("");
    await screen.findByRole("menuitem", { name: "Open in Preview" });
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent))
      .toMatchInlineSnapshot(`
        [
          "Open in Preview",
          "Open With",
        ]
      `);
    fireEvent.click(screen.getByRole("menuitem", { name: "Open in Preview" }));
    await waitFor(
      () => {
        expect(openPath.mock.calls[0]?.[0]).toEqual({
          filepath: "/Users/casey/report.pdf",
        });
      },
      { interval: 1 },
    );
  });

  it("leads a selection with the app only where one app opens them all", async () => {
    const apps: Record<string, string> = {
      "/Users/casey/a.pdf": "Preview",
      "/Users/casey/b.pdf": "Preview",
      "/Users/casey/c.png": "Preview",
      "/Users/casey/notes.txt": "TextEdit",
    };
    fileTarget.mockImplementation(({ queryKey: [, { filePath }] }) =>
      Promise.resolve({ appName: apps[filePath], iconUrl: null }),
    );
    const menuFor = (others: string[]) => (
      <DropdownMenu open>
        <DropdownMenuTrigger>More</DropdownMenuTrigger>
        <DropdownMenuContent>
          <OpenInAppMenuItems
            menuComponents={dropdownMenuComponents}
            others={others.map((hostPath) => ({ hostPath }))}
            target={{ hostPath: "/Users/casey/a.pdf" }}
          />
        </DropdownMenuContent>
      </DropdownMenu>
    );
    const { rerender } = renderWithProviders(
      menuFor(["/Users/casey/b.pdf", "/Users/casey/c.png"]),
    );

    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Open in Preview" }),
    );
    await waitFor(
      () => {
        expect(openPath.mock.calls.map(([input]) => input)).toEqual([
          { filepath: "/Users/casey/a.pdf" },
          { filepath: "/Users/casey/b.pdf" },
          { filepath: "/Users/casey/c.png" },
        ]);
      },
      { interval: 1 },
    );

    rerender(menuFor(["/Users/casey/notes.txt"]));
    await waitFor(
      () => {
        expect(
          screen.getAllByRole("menuitem").map((item) => item.textContent),
        ).toEqual(["Open With"]);
      },
      { interval: 1 },
    );
  });
});

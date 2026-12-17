import { renderWithProviders } from "@/tests/render";
import { skipToken } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OpenInAppButton, OpenInAppMenuItems } from "./open-in-app";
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

describe("OpenInAppButton", () => {
  it("names the default browser for a site and opens the page there", async () => {
    browserTarget.mockResolvedValue({
      appName: "Safari",
      iconUrl: "instrument-icon://safari.png",
    });
    renderWithProviders(
      <OpenInAppButton target={{ url: "https://example.com/a" }} />,
    );

    const button = await screen.findByRole("button", {
      name: "Open With Safari",
    });
    expect(button.querySelector("img")?.getAttribute("src")).toBe(
      "instrument-icon://safari.png",
    );
    fireEvent.click(button);
    await waitFor(
      () => {
        expect(openExternalLink.mock.calls[0]?.[0]).toEqual({
          url: "https://example.com/a",
        });
      },
      { interval: 1 },
    );
  });

  it("lists the apps that open a file on the Mac, the default first", async () => {
    fileTarget.mockResolvedValue({
      appName: "Preview",
      iconUrl: "instrument-icon://preview.png",
    });
    fileCandidates.mockResolvedValue({
      apps: [
        {
          appName: "TextEdit",
          appPath: "/System/Applications/TextEdit.app",
          iconUrl: null,
          isDefault: false,
        },
        {
          appName: "Preview",
          appPath: "/System/Applications/Preview.app",
          iconUrl: null,
          isDefault: true,
        },
      ],
    });
    renderWithProviders(
      <OpenInAppButton target={{ hostPath: "/Users/casey/report.pdf" }} />,
    );

    const button = await screen.findByRole("button", {
      name: "Open With",
    });
    fireEvent.keyDown(button, { key: "Enter" });
    await screen.findByRole("menuitem", { name: "TextEdit" });
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent))
      .toMatchInlineSnapshot(`
        [
          "Preview",
          "TextEdit",
        ]
      `);
    expect(screen.getByText("Open With")).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "Preview" }));
    await waitFor(
      () => {
        expect(openFileWith.mock.calls[0]?.[0]).toEqual({
          appPath: "/System/Applications/Preview.app",
          filePath: "/Users/casey/report.pdf",
        });
      },
      { interval: 1 },
    );
    expect(openPath).not.toHaveBeenCalled();
  });

  it("opens a file in its app where the system lists no others", async () => {
    onPlatform("win32");
    fileTarget.mockResolvedValue({
      appName: "Photos",
      iconUrl: "instrument-icon://photos.png",
    });
    renderWithProviders(
      <OpenInAppButton target={{ hostPath: "C:\\Users\\casey\\report.png" }} />,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Open With Photos" }),
    );
    await waitFor(
      () => {
        expect(openPath.mock.calls[0]?.[0]).toEqual({
          filepath: "C:\\Users\\casey\\report.png",
        });
      },
      { interval: 1 },
    );
  });

  it("falls back to a generic way out when no browser can be named", async () => {
    browserTarget.mockResolvedValue({ appName: null, iconUrl: null });
    renderWithProviders(
      <OpenInAppButton target={{ url: "https://example.com/" }} />,
    );

    const button = await screen.findByRole("button", {
      name: "Open With Default Browser",
    });
    expect(button.querySelector("img")).toBeNull();
    expect(button.querySelector("svg")).not.toBeNull();
  });

  it("holds its place empty while the app is looked up", () => {
    browserTarget.mockReturnValue(new Promise(() => null));
    const { container } = renderWithProviders(
      <OpenInAppButton target={{ url: "https://example.com/" }} />,
    );

    expect(screen.queryByRole("button")).toBeNull();
    expect(container.firstElementChild?.className).toContain("size-5.5");
  });
});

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

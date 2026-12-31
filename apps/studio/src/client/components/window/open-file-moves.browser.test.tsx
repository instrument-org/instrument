// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { flushFileWrites } from "@/client/lib/file-flush";
import { hearTabsChanged, readKept } from "@/client/lib/kept-state";
import { sharedQueryClient } from "@/client/lib/tab-router";
import { rpcClient } from "@/client/rpc/client";
import { fileHref, movedFilesAddress } from "@/shared/computer-href";
import { fileUrlOf } from "@/shared/file-url";
import { WINDOW_TABS_KEY } from "@/shared/kept-state";
import { pathAfterMoves } from "@/shared/window/host-path";
import { getDefaultStore } from "jotai";
import { withResolvers } from "radashi";
import { page, userEvent } from "vitest/browser";
import { beforeEach, expect, it, vi } from "vitest";

import videoUrl from "../../../tests/fixtures/thirty-seconds.webm?url";
import { windowTabsAtom } from "./window-tabs";

// A file being typed in goes on in the same editor when it is renamed or
// moved, whoever moves it: the caret, what is typed as it moves and the file
// it is all saved to.

const disk = vi.hoisted(() => {
  const files = new Map<string, string>();
  const read = (input: unknown) => {
    const { path } = input as { path: string };
    const content = files.get(path);
    if (content === undefined) {
      throw new Error("This file was moved or deleted.");
    }
    return { content, saveable: true, version: content };
  };
  return {
    /** The paths main was asked for the new place of. */
    asked: [] as string[],
    files,
    /** Main's word on where a file went waits for this. */
    looking: Promise.resolve() as Promise<unknown>,
    movedTo: new Map<string, string>(),
    read,
  };
});
const main = vi.hoisted(() => ({
  movePage: vi.fn(() => Promise.resolve()),
  openGuest: vi.fn(() => Promise.resolve()),
}));
vi.mock("@/client/rpc/main-client", async () => ({
  mainClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    browser: { movePage: { call: main.movePage } },
  }),
}));

vi.mock("@/client/rpc/client", async () => {
  const answers = {
    call: (route: string, input: unknown) =>
      route === "files.read" ? disk.read(input) : undefined,
    query: (route: string, input: unknown) => {
      switch (route) {
        case "files.downloadMark": {
          return { mark: "unmarked" };
        }
        case "files.probeMedia": {
          return { picture: true };
        }
        case "files.live.info": {
          const { path } = input as { path: string };
          return disk.files.has(path)
            ? { modifiedAt: disk.files.get(path)?.length ?? 0 }
            : null;
        }
        case "files.read": {
          return disk.read(input);
        }
        default: {
          return undefined;
        }
      }
    },
  };
  return {
    rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
      {
        browser: { open: { call: main.openGuest } },
        files: {
          movedTo: {
            call: ({ path }: { path: string }) => {
              disk.asked.push(path);
              return disk.looking.then(() => disk.movedTo.get(path) ?? null);
            },
          },
          write: {
            // As main does with no way to ask the disk where a file went: one
            // no longer at its path is not written, and never made again.
            call: (input: {
              baseVersion: string;
              content: string;
              path: string;
            }) =>
              Promise.resolve().then(() => {
                const now = disk.read(input);
                if (now.version !== input.baseVersion) {
                  return { ...now, ok: false };
                }
                disk.files.set(input.path, input.content);
                return { ok: true, version: input.content };
              }),
          },
        },
      },
      answers,
    ),
  };
});
vi.mock("@/client/lib/computer-file-url", async (importOriginal) => {
  /** A video plays from the fixture while it is there, and from nowhere once it is not. */
  const address = (path: string) =>
    path.endsWith(".webm") && disk.files.has(path)
      ? `${new URL(videoUrl, location.href).href}?in=${path}`
      : `/computer${path}`;
  return {
    ...(await importOriginal()),
    getComputerFileAddress: address,
    getComputerFileUrl: ({
      hostPath,
      version,
    }: {
      hostPath: string;
      version: number | string;
    }) =>
      `${address(hostPath)}${hostPath.endsWith(".webm") ? "&" : "?"}version=${version}`,
  };
});

beforeEach(() => {
  disk.files.clear();
  disk.movedTo.clear();
  disk.looking = Promise.resolve();
  const load = window.fetch.bind(window);
  vi.spyOn(window, "fetch").mockImplementation((input, init) => {
    const [, path] = /^\/computer(\/.*)$/.exec(String(input)) ?? [];
    return path === undefined
      ? load(input, init)
      : Promise.resolve(
          new Response("", { status: disk.files.has(path) ? 206 : 404 }),
        );
  });
});

function moveOnDisk(from: string, to: string) {
  const where = pathAfterMoves([{ from, to }]);
  const before = new Map(disk.files);
  disk.files.clear();
  for (const [path, content] of before) {
    disk.files.set(where(path), content);
  }
}

/** The app renames a folder, as main does it and tells the window. */
function renameInApp(from: string, to: string) {
  moveOnDisk(from, to);
  const key = `${WINDOW_TABS_KEY}/${window.__studioDrive?.windowTabs().group ?? ""}`;
  const where = pathAfterMoves([{ from, to }]);
  const moved = (value: unknown): unknown =>
    typeof value === "string"
      ? movedFilesAddress(value, where, window.api.homeDir)
      : Array.isArray(value)
        ? value.map(moved)
        : value !== null && typeof value === "object"
          ? Object.fromEntries(
              Object.entries(value).map(([name, entry]) => [
                name,
                moved(entry),
              ]),
            )
          : value;
  hearTabsChanged({
    changes: [["groups", key, moved(readKept("groups", key))]],
    moved: { moves: [{ from, to }] },
  });
}

/** Another program moves the file, which the tab's watch finds gone. */
async function moveFromOutside(from: string, to: string) {
  moveOnDisk(from, to);
  disk.movedTo.set(from, to);
  await sharedQueryClient.invalidateQueries({
    queryKey: rpcClient.files.live.info.key(),
  });
}

async function openFile(path: string, content: string) {
  disk.files.set(path, content);
  await renderAppWindow();
  window.__studioDrive?.goto(fileHref(path));
  await settled();
}

/** The first file to open in an editor starts it cold, which takes a busy CI machine more than a second. */
const editorUp = (editor: () => Element | null) =>
  vi.waitFor(
    () => {
      expect(editor()).not.toBeNull();
    },
    { timeout: 20_000 },
  );

it.each([
  {
    editor: () => document.querySelector(".cm-content"),
    name: "list.js",
    text: "const seeds = 1;\nconst rows = 2;\n",
    typed: "const seeds = 1; // one two three four\nconst rows = 2;\n",
  },
  // Two whose names leave their type to their first bytes, which can't be read
  // where the file no longer is.
  {
    editor: () => document.querySelector(".cm-content"),
    name: "list.ts",
    text: "const seeds = 1;\nconst rows = 2;\n",
    typed: "const seeds = 1; // one two three four\nconst rows = 2;\n",
  },
  {
    editor: () => document.querySelector(".cm-content"),
    name: "beds",
    text: "Peas\nBeans\n",
    typed: "Peas // one two three four\nBeans\n",
  },
  {
    editor: () => document.querySelector(".ProseMirror"),
    name: "list.md",
    text: "# Beds\n\nPeas\n\nBeans\n",
    typed: "# Beds\n\nPeas // one two three four\n\nBeans\n",
  },
])(
  "goes on typing in $name as its project is renamed and another program moves it",
  async ({ editor, name, text, typed }) => {
    await openFile(`/Users/sam/Garden/${name}`, text);
    await editorUp(editor);
    const opened = editor();
    const [line] = typed.split(" //");
    await userEvent.click(page.getByText(line?.split("\n").at(-1) ?? ""));
    await userEvent.keyboard("{End} // one ");

    renameInApp("/Users/sam/Garden", "/Users/sam/Yard");
    await userEvent.keyboard("two ");
    await settled();

    const moved = `/Users/sam/Sheds/${name}`;
    const movedYet = moveFromOutside(`/Users/sam/Yard/${name}`, moved);
    await userEvent.keyboard("three ");
    await movedYet;
    await settled();
    await userEvent.keyboard("four");
    await flushFileWrites(moved);

    expect(editor()).toBe(opened);
    expect(document.activeElement).toBe(opened);
    expect(Object.fromEntries(disk.files)).toEqual({ [moved]: typed });
    expect(document.querySelector("[data-sonner-toast]")).toBeNull();
  },
  60_000,
);

it("goes on in an open CSV cell, and the next one, as its project is renamed and another program moves it", async () => {
  await openFile("/Users/sam/Garden/list.csv", "item,price\nPeas,1\nBeans,2\n");
  await userEvent.click(page.getByRole("gridcell", { name: "1" }).last());
  await userEvent.keyboard("3");

  renameInApp("/Users/sam/Garden", "/Users/sam/Yard");
  await userEvent.keyboard("4");
  await settled();

  const moved = "/Users/sam/Sheds/list.csv";
  const movedYet = moveFromOutside("/Users/sam/Yard/list.csv", moved);
  await userEvent.keyboard("5{Enter}");
  await movedYet;
  await settled();
  await userEvent.keyboard("6{Enter}");
  await flushFileWrites(moved);

  expect(Object.fromEntries(disk.files)).toEqual({
    [moved]: "item,price\nPeas,345\nBeans,6\n",
  });
}, 60_000);

it("starts a new editor on another file put where the open one was", async () => {
  await openFile("/Users/sam/Garden/list.js", "peas\n");
  await editorUp(() => document.querySelector(".cm-content"));
  const opened = document.querySelector(".cm-content");
  renameInApp("/Users/sam/Garden", "/Users/sam/Yard");
  await settled();
  expect(document.querySelector(".cm-content")).toBe(opened);

  disk.files.set("/Users/sam/Garden/list.js", "beans\n");
  window.__studioDrive?.goto(fileHref("/Users/sam/Garden/list.js"));
  await expect.element(page.getByText("beans")).toBeVisible();
  expect(document.querySelector(".cm-content")).not.toBe(opened);
}, 60_000);

it("leaves an HTML file's page up as another program moves the file", async () => {
  const from = "/Users/sam/Garden/form.html";
  const to = "/Users/sam/Yard/form.html";
  await openFile(from, "<input>");
  const pages = () =>
    getDefaultStore()
      .get(windowTabsAtom)
      .tabs.flatMap((tab) => (tab.kind === "page" ? [tab.url] : []));
  await vi.waitFor(() => {
    expect(pages()).toEqual([fileUrlOf(from)]);
  });
  main.openGuest.mockClear();

  await moveFromOutside(from, to);
  await vi.waitFor(() => {
    expect(pages()).toEqual([fileUrlOf(to)]);
  });
  await settled();
  expect(main.movePage).toHaveBeenCalledWith(
    expect.objectContaining({ from, to }),
  );
  expect(main.openGuest).not.toHaveBeenCalled();
}, 60_000);

it("plays a video on from where it was as another program moves it", async () => {
  const from = "/Users/sam/Garden/walk.webm";
  const to = "/Users/sam/Yard/walk.webm";
  disk.files.set(from, "a video");
  await renderAppWindow();
  window.__studioDrive?.goto(fileHref(from));
  const video = () => document.querySelector("video");
  await expect.poll(() => video()?.duration, { timeout: 20_000 }).toBe(30);
  const opened = video();
  if (!opened) {
    throw new Error("no video");
  }
  opened.currentTime = 12;
  await expect.poll(() => opened.seeking).toBe(false);
  const playing = opened.currentSrc;

  // Gone from its old path, with main still looking for where it went.
  const found = withResolvers<undefined>();
  disk.looking = found.promise;
  disk.asked.length = 0;
  await moveFromOutside(from, to);
  await expect.poll(() => disk.asked).toEqual([from]);
  expect(video()).toBe(opened);
  expect(opened.currentSrc).toBe(playing);

  found.resolve(undefined);
  await expect.poll(() => opened.currentSrc).toContain(`in=${to}`);
  // Past it where the video started by itself, as one does with someone here.
  await expect.poll(() => opened.currentTime).toBeGreaterThanOrEqual(12);
  expect(video()).toBe(opened);
}, 60_000);

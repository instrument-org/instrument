import { ORPCError } from "@orpc/client";
import type { ToastKind, ToastOptions } from "@/client/lib/toast-list";
import { describe, expect, it, vi } from "vitest";

const shown: { title: unknown; data: ToastOptions | undefined }[] = [];
vi.mock("@/client/lib/toast-list", () => ({
  toastList: {
    dismiss: vi.fn(),
    show: (kind: ToastKind, title: unknown, data?: ToastOptions) => {
      if (kind === "error") {
        shown.push({ data, title });
      }
      return 1;
    },
  },
}));

const { setToastDeveloperMode } = await import("@/client/lib/toast");
const { rootParentSearch } = await import("./computer-folder-paths");
const {
  fileActionFailed,
  dropEffectOf,
  filesToPaste,
  placedMessage,
  rowPress,
  undoFailed,
} = await import("./finder-actions");
const { listingCommandOf } = await import("../extend/file-system-keys");

// With Quick Look up, the arrows are handed to the listing's selected row.
it.each([
  { held: "metaKey", os: "mac" },
  { held: "altKey", os: "windows" },
  { held: "altKey", os: "linux" },
] as const)(
  "keeps $held on ↑ handed on from Quick Look, so it goes up a folder on $os",
  ({ held, os }) => {
    const press = new KeyboardEvent("keydown", {
      [held]: true,
      key: "ArrowUp",
    });
    expect(listingCommandOf(rowPress(press), os)).toEqual({ type: "parent" });
  },
);

// Up from the top of the tab's tree selects the root in the folder above.
// It is a walk, which keeps the tab's layout (files-step.test.ts).
it.each(["/Users/sam/Documents", "C:\\Users\\sam\\Documents"])(
  "goes up from its root at %s with the root selected",
  (root) => {
    expect(rootParentSearch(root)).toMatchObject({ select: "Documents/" });
  },
);

it.each(["/", "C:\\", "\\\\server\\share"])(
  "goes up from the top of the disk at %s to the computer",
  (root) => {
    expect(rootParentSearch(root)).toEqual({ path: "", root: "computer:" });
  },
);

it("goes up from a disk mounted in a folder to the computer", () => {
  expect(rootParentSearch("/Volumes/Backup", { isDisk: true })).toMatchObject({
    root: "computer:",
  });
});

// Without Full Disk Access the app cannot find what it moved to the Trash, so
// the move is journaled with nowhere to put it back from, and ⌘Z refuses it.
it("says why ⌘Z cannot put something back, outside developer mode", () => {
  setToastDeveloperMode(false);
  fileActionFailed(
    "Couldn’t undo that",
    new ORPCError("CANNOT_UNDO", {
      message:
        "Instrument couldn’t find “notes.txt” in the Trash. You can put it back from there in Finder.",
    }),
  );
  expect(shown).toEqual([
    {
      data: expect.objectContaining({
        description:
          "Instrument couldn’t find “notes.txt” in the Trash. You can put it back from there in Finder.",
      }),
      title: "Couldn’t undo that",
    },
  ]);
});

// The system's file manager does nothing on ⌘Z with nothing to take back.
it("says nothing when ⌘Z has nothing to undo, and why when an undo fails", () => {
  shown.length = 0;
  undoFailed(
    new ORPCError("NOTHING_TO_UNDO", { message: "There is nothing to undo" }),
  );
  expect(shown).toEqual([]);
  undoFailed(new ORPCError("CANNOT_UNDO", { message: "It is gone." }));
  expect(shown.map((each) => each.title)).toEqual(["Couldn’t undo that"]);
});

// The Finder's Copy leaves each file on an item of its own, which the page's
// paste event reads only the first of, so the computer's list wins; text on
// the clipboard is never anything a paste here copies.
it("pastes the computer's list of files over the paste's own, and nothing for text alone", () => {
  const event = [{ hostPath: "/a.txt", isFolder: false }];
  const computer = [
    { isFolder: false, path: "/a.txt" },
    { isFolder: true, path: "/pics" },
  ];
  expect(filesToPaste(computer, event)).toEqual([
    { hostPath: "/a.txt", isFolder: false },
    { hostPath: "/pics", isFolder: true },
  ]);
  expect(filesToPaste([], event)).toEqual(event);
  expect(filesToPaste([], [])).toEqual([]);
});

// What the toast says a drop or paste did; skipped ones only when nothing
// else was done.
it.each([
  [[{ how: "moved", path: "/r/a.txt", replaced: false }], 0],
  [[{ how: "moved", path: "/r/a.txt", replaced: true }], 0],
  [
    [
      { how: "moved", path: "/r/a.txt", replaced: true },
      { how: "copied", path: "/r/b", replaced: false },
      { how: "moved", path: "/r/c", replaced: true },
    ],
    1,
  ],
  [[{ how: "copied", path: "/r/a.txt", replaced: false }], 2],
  [[], 2],
  [[], 1],
] as const)("words what a drop did: %j, %i skipped", (placed, skipped) => {
  expect(
    placedMessage({ folderName: "Reports", placed, skipped }),
  ).toMatchSnapshot();
});

describe("what the pointer says a drop will do", () => {
  const drop = (over: Partial<Parameters<typeof dropEffectOf>[0]>) =>
    dropEffectOf({
      altKey: false,
      carried: ["/Users/mac-user/a.txt"],
      into: "/Users/mac-user/docs",
      isMac: true,
      ...over,
    });

  it.each([
    ["a row on its own disk", {}, "move"],
    ["with Option", { altKey: true }, "copy"],
    ["onto another disk", { into: "/Volumes/Drive/docs" }, "copy"],
    ["from outside the app", { carried: [] }, "copy"],
    ["off the Mac", { isMac: false }, "copy"],
  ] as const)("%s", (_, over, effect) => {
    expect(drop(over)).toBe(effect);
  });
});

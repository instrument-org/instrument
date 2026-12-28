import {
  type FileSystemItem,
  type FileSystemHandle,
} from "@/client/components/extend/file-system-types";
import { downloadFile } from "@/client/lib/file-actions";
import { storedWordsAtom } from "@/client/atoms/prompt-value";
import { chatHref } from "@/shared/window/window-href";
import { renderWithProviders } from "@/tests/render";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { act } from "@testing-library/react";
import { type ComponentProps, useEffect } from "react";
import { expect, it, vi } from "vitest";

import { WindowContext } from "./context";
import { GroupTabContext } from "./group-tab";
import { useFolderMenus } from "./use-folder-menus";
import { seedWindowTabsAtom } from "./window-tabs";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));
vi.mock("@/client/lib/file-actions", async (importOriginal) => ({
  ...(await importOriginal()),
  downloadFile: vi.fn(() => Promise.resolve()),
}));

const chatId = ChatIdSchema.parse("2026-12-10-files-beside");
const FOLDER = "/Users/mac-user/Pricing";
const item = (kind: "file" | "folder", name: string): FileSystemItem => ({
  kind,
  metadata: { hostPath: `${FOLDER}/${name}` },
  path: kind === "folder" ? `Pricing/${name}/` : `Pricing/${name}`,
});
const SHEET = item("file", "rates.xlsx");
const APP = item("file", "Rates.app");
const OLD = item("folder", "Old");

/** The folder's menus in a tab of Files, with `beside` up across from it, and `selected` picked. */
function menusBeside(beside: string, selected: FileSystemItem[] = []) {
  const held: { menus?: ReturnType<typeof useFolderMenus> } = {};
  const known = {
    allSelectedPaths: selected.map((each) => each.path),
    browserRef: { current: null },
    current: "",
    favorites: [],
    fileSystemRef: { current: null as FileSystemHandle | null },
    infoItems: [],
    isApp: () => false,
    keptInPlace: () => undefined,
    onScreen: "",
    opensOutside: () => false,
    packagePaths: new Set([`${FOLDER}/Rates.app`]),
    selectedItems: selected,
  };
  const Files = () => {
    const menus = useFolderMenus(
      // `as`: the acts no case here presses are left out.
      known as unknown as Parameters<typeof useFolderMenus>[0],
    );
    useEffect(() => {
      held.menus = menus;
    });
    return null;
  };
  const { store } = renderWithProviders(
    // `as`: only that there is a window is read here.
    <WindowContext value={{} as ComponentProps<typeof WindowContext>["value"]}>
      <GroupTabContext
        value={{
          close: vi.fn(),
          id: "files",
          isShown: true,
          showPage: vi.fn(),
          step: vi.fn(),
          versionsOf: undefined,
        }}
      >
        <Files />
      </GroupTabContext>
    </WindowContext>,
  );
  act(() => {
    store.set(seedWindowTabsAtom, {
      activeByGroup: { g: "files" },
      besideByGroup: { g: "beside" },
      groups: {},
      tabs: [
        { group: "g", href: "/files", id: "files", kind: "screen" },
        { group: "g", href: beside, id: "beside", kind: "screen", side: 1 },
      ],
    });
  });
  const actionsFor = (row: FileSystemItem) => held.menus?.menuActionsFor(row);
  return { actionsFor, store };
}

it("saves a copy of one file, and of no folder, package or selection", () => {
  const { actionsFor } = menusBeside("/files");
  actionsFor(SHEET)?.onSaveCopy?.();
  expect(downloadFile).toHaveBeenCalledWith(
    expect.objectContaining({
      filename: "rates.xlsx",
      hostPath: `${FOLDER}/rates.xlsx`,
    }),
  );
  expect(actionsFor(OLD)?.onSaveCopy).toBeUndefined();
  expect(actionsFor(APP)?.onSaveCopy).toBeUndefined();
  expect(
    menusBeside("/files", [SHEET, OLD]).actionsFor(SHEET)?.onSaveCopy,
  ).toBeUndefined();
});

it("adds a row to the chat beside the folder, and only with one there", () => {
  expect(menusBeside("/files").actionsFor(SHEET)?.onAddToChat).toBeUndefined();
  const { actionsFor, store } = menusBeside(chatHref(chatId));
  act(() => {
    actionsFor(SHEET)?.onAddToChat?.();
    actionsFor(OLD)?.onAddToChat?.();
  });
  expect(store.get(storedWordsAtom({ chatId, scope: "chat" })).trim()).toBe(
    `${FOLDER}/rates.xlsx ${FOLDER}/Old/`,
  );
});

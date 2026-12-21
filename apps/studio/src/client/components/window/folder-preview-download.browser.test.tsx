// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { computerFolderViewsAtom } from "@/client/atoms/window";
import { sharedQueryClient } from "@/client/lib/tab-router";
import { rpcClient } from "@/client/rpc/client";
import { defaultStringifySearch } from "@tanstack/react-router";
import { type ComputerFolder } from "@instrument-org/workspace/client";
import { getDefaultStore } from "jotai";
import { expect, it, onTestFinished, vi } from "vitest";

import { folderViewKey } from "./computer-folder-paths";

const ROOT = "/Users/sam/Notes";

const folder: ComputerFolder = {
  display: "~/Notes",
  entries: ["a.pdf", "b.md", "c.txt", "d.pdf"].map((name) => ({
    kind: "file",
    name,
    path: `${ROOT}/${name}`,
  })),
  kind: "listing",
  path: ROOT,
  total: 4,
  truncated: false,
};

/** The listing asked for answered from `folder`. */
function answer() {
  for (const query of sharedQueryClient.getQueryCache().findAll({
    queryKey: rpcClient.workspace.computer.list.key(),
  })) {
    if (query.state.data === undefined) {
      sharedQueryClient.setQueryData(query.queryKey, folder);
    }
  }
}

/** The files a cloud download was asked for, by path. */
function downloadsAsked() {
  return (
    sharedQueryClient
      .getQueryCache()
      .findAll({ queryKey: rpcClient.files.downloadFromCloud.key() })
      .map((query) => {
        // An oRPC key: the route's path, then what it was called with.
        const [, options] = query.queryKey as [
          unknown,
          { input?: { path?: string } },
        ];
        return options.input?.path;
      })
      // A tab with no file to show keeps a disabled download query, never asked.
      .filter((path) => path !== undefined)
      .toSorted()
  );
}

const row = (path: string) =>
  vi.waitFor(() => {
    const found = document.querySelector(`[data-file-system-item="${path}"]`);
    if (!found) {
      throw new Error(`no row ${path}`);
    }
    return found;
  });

/** A plain click, which selects a row. */
async function press(node: Element) {
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"]) {
    node.dispatchEvent(
      type.startsWith("pointer")
        ? new PointerEvent(type, { bubbles: true, button: 0, isPrimary: true })
        : new MouseEvent(type, { bubbles: true, button: 0 }),
    );
  }
  node.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
  await settled();
}

it("downloads the file in Quick Look and the files either side of it", async () => {
  await renderAppWindow();
  getDefaultStore().set(computerFolderViewsAtom, {
    [folderViewKey(ROOT, "", window.api.homeDir)]: {
      sort: { direction: "asc", key: "name" },
      view: "list",
    },
  });
  sharedQueryClient.setQueryData(
    rpcClient.workspace.computer.places.queryKey(),
    { favorites: [], volumes: [] },
  );
  answer();
  onTestFinished(
    sharedQueryClient.getQueryCache().subscribe(() => {
      answer();
    }),
  );
  window.__studioDrive?.goto(
    `/files${defaultStringifySearch({ path: "", root: ROOT, view: "list" })}`,
  );
  await settled();

  await press(await row("b.md"));
  expect(downloadsAsked()).toEqual([]);
  (await row("b.md")).dispatchEvent(
    new KeyboardEvent("keydown", { bubbles: true, code: "Space", key: " " }),
  );

  await vi.waitFor(() => {
    expect(downloadsAsked()).toEqual([
      `${ROOT}/a.pdf`,
      `${ROOT}/b.md`,
      `${ROOT}/c.txt`,
    ]);
  });
});

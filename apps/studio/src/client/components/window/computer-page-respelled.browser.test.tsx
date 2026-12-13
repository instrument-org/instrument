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

// A disk that does not tell letter case apart reads a folder renamed from
// "school photos" to "School Photos" by either spelling, so the tab standing
// in the old one reads it fine. Only the folder above says which is there.

const ROOT = "/Users/sam/Photos";

function listing(path: string, names: string[]): ComputerFolder {
  return {
    display: path.replace("/Users/sam", "~"),
    entries: names.map((name) => ({
      kind: name.endsWith("/") ? "folder" : "file",
      name: name.replace(/\/$/, ""),
      path: `${path}/${name.replace(/\/$/, "")}`,
    })),
    kind: "listing",
    path,
    total: names.length,
    truncated: false,
  };
}

const folders: Record<string, ComputerFolder> = {
  [ROOT]: listing(ROOT, ["Family/", "School Photos/"]),
  [`${ROOT}/School Photos`]: listing(`${ROOT}/School Photos`, ["2024.jpg"]),
};

/** Every listing asked for answered from `folders`, by any letter case. */
function answer() {
  const asked = sharedQueryClient.getQueryCache().findAll({
    queryKey: rpcClient.workspace.computer.list.key(),
  });
  for (const query of asked) {
    // An oRPC key: the route's path, then what it was called with.
    const [, options] = query.queryKey as [
      unknown,
      { input?: { path?: string } },
    ];
    const path = options.input?.path?.replace(/\/$/, "").toLowerCase();
    const folder = Object.entries(folders).find(
      ([at]) => at.toLowerCase() === path,
    )?.[1];
    if (folder && query.state.data === undefined) {
      sharedQueryClient.setQueryData(query.queryKey, folder);
    }
  }
}

const rows = () =>
  [...document.querySelectorAll("[data-file-system-item]")].map((node) =>
    node.getAttribute("data-file-system-item"),
  );

const columns = () =>
  [...document.querySelectorAll("[data-file-system-folder]")].map((node) =>
    node.getAttribute("data-file-system-folder"),
  );

it("follows a folder renamed only in letter case, with no row for its old spelling", async () => {
  await renderAppWindow();
  getDefaultStore().set(computerFolderViewsAtom, {
    [folderViewKey(ROOT, "", window.api.homeDir)]: {
      group: "none",
      sort: { direction: "asc", key: "name" },
      view: "columns",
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
    `/files${defaultStringifySearch({
      path: "school photos/",
      root: ROOT,
      select: "school photos/",
      view: "columns",
    })}`,
  );
  await settled();
  await vi.waitFor(() => {
    expect(columns()).toEqual(["", "School Photos/"]);
  });
  expect(rows()).toEqual([
    "Family/",
    "School Photos/",
    "School Photos/2024.jpg",
  ]);
});

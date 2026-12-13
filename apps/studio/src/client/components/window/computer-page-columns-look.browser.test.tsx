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

// The columns draw every column in one grouping, as the Finder's do, so a
// folder selected deeper in them leaves the grouping as it was.

const ROOT = "/Users/sam/Desktop";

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
  [ROOT]: listing(ROOT, ["Test/", "a.png"]),
  [`${ROOT}/Test`]: listing(`${ROOT}/Test`, ["Inside/", "b.png"]),
  [`${ROOT}/Test/Inside`]: listing(`${ROOT}/Test/Inside`, []),
};

/** Every listing asked for answered from `folders`. */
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
    const path = options.input?.path
      ?.replace(/^~/, "/Users/sam")
      .replace(/\/$/, "");
    const folder = path === undefined ? undefined : folders[path];
    if (folder && query.state.data === undefined) {
      sharedQueryClient.setQueryData(query.queryKey, folder);
    }
  }
}

const row = (path: string) =>
  vi.waitFor(() => {
    const found = document.querySelector(`[data-file-system-item="${path}"]`);
    if (!found) {
      throw new Error(`no row ${path}`);
    }
    return found;
  });

/** A plain click, which is how the columns are walked into. */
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

/** The group headings each column shows, by the folder it lists. */
const headings = () =>
  Object.fromEntries(
    [...document.querySelectorAll("[data-file-system-folder]")].map(
      (column) => [
        column.getAttribute("data-file-system-folder"),
        ["Folders", "Images"].filter((label) =>
          [...column.querySelectorAll("span")].some(
            (span) => span.textContent === label,
          ),
        ),
      ],
    ),
  );

it("keeps the columns grouped as a folder deeper in them is selected", async () => {
  await renderAppWindow();
  getDefaultStore().set(computerFolderViewsAtom, {
    [folderViewKey(ROOT, "", window.api.homeDir)]: {
      group: "kind",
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
    `/files${defaultStringifySearch({ path: "", root: ROOT, view: "columns" })}`,
  );
  await settled();
  await row("Test/");
  expect(headings()).toEqual({ "": ["Folders", "Images"] });

  await press(await row("Test/"));
  await press(await row("Test/Inside/"));
  await vi.waitFor(() => {
    expect(headings()).toEqual({
      "": ["Folders", "Images"],
      "Test/": ["Folders", "Images"],
      "Test/Inside/": [],
    });
  });
});

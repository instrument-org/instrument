import { renderInBrowser } from "@/tests/render-browser";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import { ProjectDialog } from "./project-dialog";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    utils: { showFolderPicker: { call: vi.fn() } },
    // A folder's path names the places the computer has.
    workspace: {
      computer: {
        iCloudApp: {
          queryOptions: () => ({
            queryFn: () => null,
            queryKey: ["iCloudApp"],
          }),
        },
        places: {
          queryOptions: () => ({
            queryFn: () => ({ pinned: [], volumes: [] }),
            queryKey: ["places"],
          }),
        },
      },
      storage: {
        location: {
          queryOptions: () => ({
            queryFn: () => ({ rootDir: "/Users/me/Instrument" }),
            queryKey: ["storage-location"],
          }),
        },
      },
    },
  }),
}));
// The emoji picker's set and its decision-model results are out of reach here.
vi.mock("./emoji-set", () => ({ useEmojiSet: () => [] }));
vi.mock("./emoji-suggestions", () => ({
  useEmojiSuggestions: () => ({ suggestions: [] }),
}));
// A folder's icon asks the computer what kind of place it is.
vi.mock("@/client/components/window/folder-mark", () => ({
  FolderMark: () => null,
}));

const DEEP = `/Users/me/${"a-folder-with-a-long-name/".repeat(8)}Garden`;

function nameField() {
  const field = document.querySelector<HTMLInputElement>(
    "[placeholder='Project name']",
  );
  if (!field) {
    throw new Error("the dialog did not render its name field");
  }
  return field;
}

/** The dialog as the window holds it: the project it makes joins the names in use as it closes. */
function MakingAProject({ onMade }: { onMade?: () => void }) {
  const [open, setOpen] = useState(true);
  const [names, setNames] = useState<string[]>([]);
  return (
    <ProjectDialog
      mode="create"
      onCreate={(project) => {
        onMade?.();
        setNames([project.name]);
        return Promise.resolve();
      }}
      onOpenChange={setOpen}
      open={open}
      otherNames={names}
    />
  );
}

it("never calls a project it just made a name in use as it closes", async () => {
  await renderInBrowser(<MakingAProject />);
  await userEvent.fill(nameField(), "Kitchen remodel");
  const create = [...document.querySelectorAll("button")].find((button) =>
    button.textContent.startsWith("Create"),
  );
  if (!create) {
    throw new Error("the dialog did not render Create");
  }
  // Whatever was put on screen from the press until the dialog has gone,
  // its closing animation included.
  const shown: string[] = [];
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        shown.push(node.textContent ?? "");
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  await userEvent.click(create);
  await expect.poll(() => document.querySelector("[role=dialog]")).toBeNull();
  observer.disconnect();

  expect(shown.filter((text) => text.includes("already a project"))).toEqual(
    [],
  );
});

it("makes a project once when Enter is pressed again as it closes", async () => {
  const made = vi.fn();
  await renderInBrowser(<MakingAProject onMade={made} />);
  await userEvent.fill(nameField(), "Kitchen remodel");
  await userEvent.keyboard("{Enter}{Enter}");
  await expect.poll(() => document.querySelector("[role=dialog]")).toBeNull();

  expect(made).toHaveBeenCalledOnce();
});

it("keeps a folder with a long path inside the dialog", async () => {
  await renderInBrowser(
    <ProjectDialog
      mode="edit"
      onChange={vi.fn()}
      onDelete={vi.fn()}
      onInstructions={vi.fn()}
      onOpenChange={vi.fn()}
      open
      otherNames={[]}
      project={{
        folder: DEEP,
        folders: [{ path: DEEP }],
        id: "top_1",
        name: "Garden",
      }}
    />,
  );

  const dialog = document.querySelector("[role=dialog]");
  const row = dialog?.querySelector("ul li");
  const save = [...(dialog?.querySelectorAll("button") ?? [])].find((button) =>
    button.textContent.startsWith("Save"),
  );
  if (!dialog || !row || !save) {
    throw new Error("the dialog did not render its folder and Save");
  }
  const edge = dialog.getBoundingClientRect().right;
  expect(row.getBoundingClientRect().right).toBeLessThan(edge);
  expect(save.getBoundingClientRect().right).toBeLessThan(edge);
});

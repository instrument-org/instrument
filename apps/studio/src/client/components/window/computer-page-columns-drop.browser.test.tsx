// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { trackSelfFileDrag } from "@/client/lib/self-file-drag";
import { sharedQueryClient } from "@/client/lib/tab-router";
import { rpcClient } from "@/client/rpc/client";
import { defaultStringifySearch } from "@tanstack/react-router";
import { type ComputerFolder } from "@instrument-org/workspace/client";
import { expect, it, onTestFinished, vi } from "vitest";

// A row of the Finder's own dragged out of the column it is in and let go
// on the column of a folder further left, as the Finder's columns take it:
// that column is outlined while the drag is over it, and what moved there
// is selected in it, with the columns left open as far as that folder.

const ROOT = "/Users/sam/Desktop";
const INSIDE = `${ROOT}/Test/Test Inside`;

// Every move asked of the main process, which moves everything asked.
const moved = vi.hoisted(() =>
  vi.fn((input: { folder: string; paths: string[] }) => ({
    failure: null,
    journalId: null,
    placed: input.paths.map((from) => ({
      from,
      path: `${input.folder}/${from.split("/").at(-1) ?? ""}`,
    })),
    protection: null,
    skipped: [],
    trashed: [],
  })),
);
vi.mock("@/client/rpc/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/client/rpc/client")>();
  const files = new Proxy(actual.rpcClient.files, {
    get: (target, key, receiver) =>
      key === "clashes"
        ? { call: () => Promise.resolve({ clashes: [] }) }
        : key === "moveInto"
          ? {
              call: (input: { folder: string; paths: string[] }) =>
                Promise.resolve(moved(input)),
            }
          : Reflect.get(target, key, receiver),
  });
  return {
    ...actual,
    rpcClient: new Proxy(actual.rpcClient, {
      get: (target, key, receiver) =>
        key === "files" ? files : Reflect.get(target, key, receiver),
    }),
  };
});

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

const beforeMove: Record<string, ComputerFolder> = {
  [ROOT]: listing(ROOT, ["Test/"]),
  [`${ROOT}/Test`]: listing(`${ROOT}/Test`, ["Test Inside/"]),
  [INSIDE]: listing(INSIDE, ["a.png", "b.png"]),
};
const afterMove: Record<string, ComputerFolder> = {
  ...beforeMove,
  [`${ROOT}/Test`]: listing(`${ROOT}/Test`, ["Test Inside/", "a.png"]),
  [INSIDE]: listing(INSIDE, ["b.png"]),
};
// What the disk lists; set again at the start of each attempt, so a retry
// does not start from the listings an earlier attempt's move left.
let folders = beforeMove;

/** Every listing asked for answered from `folders`; `again` answers those already answered too, as a re-read after a change does. */
function answer({ again = false } = {}) {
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
    if (folder && (again || query.state.data === undefined)) {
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

function fire(node: Element, type: string, dataTransfer: DataTransfer) {
  node.dispatchEvent(
    new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }),
  );
}

const columns = () =>
  [...document.querySelectorAll("[data-file-system-folder]")].map((each) =>
    each.getAttribute("data-file-system-folder"),
  );

const selected = () =>
  [
    ...document.querySelectorAll(
      '[data-file-system-item][aria-selected="true"]',
    ),
  ].map((each) => each.getAttribute("data-file-system-item"));

const outlined = (node: Element) =>
  node.querySelector(":scope > .ring-ring\\/75") !== null;

it("outlines the column a drag of rows is over and leaves what moved selected there", async () => {
  folders = beforeMove;
  moved.mockClear();
  await renderAppWindow();
  Object.defineProperty(window, "api", {
    configurable: true,
    value: {
      ...window.api,
      getFilePath: (file: File) => `${INSIDE}/${file.name}`,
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
  // Walked into from the top, so the columns start at the root.
  await press(await row("Test/"));
  await press(await row("Test/Test Inside/"));
  await press(await row("Test/Test Inside/a.png"));
  expect(columns()).toEqual(["", "Test/", "Test/Test Inside/"]);

  const testColumn = document.querySelector(
    '[data-file-system-folder="Test/"]',
  );
  if (!testColumn) {
    throw new Error("no Test column");
  }
  const data = new DataTransfer();
  data.items.add(new File(["a"], "a.png", { type: "image/png" }));
  trackSelfFileDrag([`${INSIDE}/a.png`]);
  fire(testColumn, "dragenter", data);
  fire(testColumn, "dragover", data);
  await vi.waitFor(() => {
    expect(outlined(testColumn)).toBe(true);
  });
  // The column is what is outlined, not the folder's row in the one before.
  expect((await row("Test/")).className.includes("ring-brand-500")).toBe(false);

  fire(testColumn, "drop", data);
  await vi.waitFor(() => {
    expect(moved).toHaveBeenCalledWith({
      folder: `${ROOT}/Test`,
      paths: [`${INSIDE}/a.png`],
      replacing: {},
      resolutions: {},
    });
  });
  folders = afterMove;
  answer({ again: true });
  // The columns follow the selection a render behind it (a deferred value),
  // so they are waited for with it.
  await vi.waitFor(() => {
    expect(selected()).toEqual(["Test/a.png"]);
    expect(columns()).toEqual(["", "Test/"]);
  });
  expect(outlined(testColumn)).toBe(false);
});

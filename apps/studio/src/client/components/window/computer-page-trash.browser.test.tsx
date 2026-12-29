// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { answerFilesSidebar, renderAppWindow } from "@/tests/app-window";
import { sharedQueryClient } from "@/client/lib/tab-router";
import { rpcClient } from "@/client/rpc/client";
import { defaultStringifySearch } from "@tanstack/react-router";
import { type ComputerFolder } from "@instrument-org/workspace/client";
import { expect, it, onTestFinished, vi } from "vitest";

// Files moved to the Trash leave the list at the press, ahead of the move,
// and the ones a move that fails leaves behind come back.

const ROOT = "/Users/sam/Recipes";

/** Each move to the Trash asked for and not yet answered, by path. */
const asked = vi.hoisted(
  () => new Map<string, { fail: () => void; move: () => void }>(),
);
vi.mock("@/client/rpc/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/client/rpc/client")>();
  const trash = {
    call: ({ path }: { path: string }) =>
      new Promise((resolve, reject) => {
        asked.set(path, {
          fail: () => reject(new Error("The disk is locked")),
          move: () => resolve({ journalId: path }),
        });
      }),
  };
  const files = new Proxy(actual.rpcClient.files, {
    get: (target, key, receiver) =>
      key === "trash" ? trash : Reflect.get(target, key, receiver),
  });
  return {
    ...actual,
    rpcClient: new Proxy(actual.rpcClient, {
      get: (target, key, receiver) =>
        key === "files" ? files : Reflect.get(target, key, receiver),
    }),
  };
});

const NAMES = ["a.txt", "b.txt", "c.txt", "d.txt"];
const folder: ComputerFolder = {
  display: "~/Recipes",
  entries: NAMES.map((name) => ({
    kind: "file",
    name,
    path: `${ROOT}/${name}`,
  })),
  kind: "listing",
  path: ROOT,
  total: NAMES.length,
  truncated: false,
};

/** The folder, told once: what changes after is what the page says of it. */
function answer() {
  for (const query of sharedQueryClient.getQueryCache().findAll({
    queryKey: rpcClient.workspace.computer.list.key(),
  })) {
    if (query.state.data === undefined) {
      sharedQueryClient.setQueryData(query.queryKey, folder);
    }
  }
}

const rowsOf = (selector: string) =>
  [...document.querySelectorAll(selector)].map((node) =>
    node.getAttribute("data-file-system-item"),
  );
const rows = () => rowsOf("[data-file-system-item]");
const selected = () => rowsOf('[data-file-system-item][aria-selected="true"]');

async function open() {
  asked.clear();
  await renderAppWindow();
  answerFilesSidebar();
  answer();
  onTestFinished(
    sharedQueryClient.getQueryCache().subscribe(() => {
      answer();
    }),
  );
  window.__studioDrive?.goto(
    `/files${defaultStringifySearch({ path: "", root: ROOT, view: "table" })}`,
  );
  await settled();
  await vi.waitFor(() => {
    expect(rows()).toEqual(NAMES);
  });
}

async function click(name: string, how: MouseEventInit = {}) {
  const row = document.querySelector<HTMLElement>(
    `[data-file-system-item="${name}"]`,
  );
  row?.dispatchEvent(
    new MouseEvent("click", { bubbles: true, detail: 1, ...how }),
  );
  row?.focus();
  await settled();
}

async function pressTrash() {
  document.activeElement?.dispatchEvent(
    new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Backspace",
      metaKey: true,
    }),
  );
  await settled();
}

const answerTo = async (name: string, how: "fail" | "move") => {
  await vi.waitFor(() => {
    expect(asked.has(`${ROOT}/${name}`)).toBe(true);
  });
  asked.get(`${ROOT}/${name}`)?.[how]();
  await settled();
};

it("takes a file out at the press and brings back, selected, one that can't be moved", async () => {
  await open();
  await click("b.txt");
  await pressTrash();
  expect(rows()).toEqual(["a.txt", "c.txt", "d.txt"]);
  expect(selected()).toEqual(["c.txt"]);

  await answerTo("b.txt", "fail");
  await vi.waitFor(() => {
    expect(rows()).toEqual(NAMES);
    expect(selected()).toEqual(["b.txt"]);
  });
});

it("brings back only the ones of several that stayed", async () => {
  await open();
  await click("a.txt");
  await click("c.txt", { shiftKey: true });
  await pressTrash();
  expect(rows()).toEqual(["d.txt"]);

  await answerTo("a.txt", "move");
  await answerTo("b.txt", "fail");
  await vi.waitFor(() => {
    expect(rows()).toEqual(["b.txt", "c.txt", "d.txt"]);
    expect(selected()).toEqual(["b.txt", "c.txt"]);
  });
});

it("leaves the selection where a second press has taken it when the first fails", async () => {
  await open();
  await click("a.txt");
  await pressTrash();
  await pressTrash();
  expect(rows()).toEqual(["c.txt", "d.txt"]);

  await answerTo("b.txt", "move");
  expect(rows()).toEqual(["c.txt", "d.txt"]);
  await answerTo("a.txt", "fail");
  await vi.waitFor(() => {
    expect(rows()).toEqual(["a.txt", "c.txt", "d.txt"]);
  });
  expect(selected()).toEqual(["c.txt"]);
});

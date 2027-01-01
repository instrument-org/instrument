import type { ProjectDeleteChoice } from "./use-delete-project";
import type { ToastKind, ToastOptions } from "@/client/lib/toast-list";
import {
  deletedChatsAtom,
  discardingDraftsAtom,
} from "@/client/atoms/deleted-chats";
import {
  draftsAtom,
  resetDrafts,
  updateDraftAtom,
} from "@/client/drafts/store";
import { getDefaultStore } from "jotai";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { withResolvers } from "radashi";
import { beforeEach, expect, it, vi } from "vitest";

const { answers, shown } = vi.hoisted(() => ({
  answers: new Map<string, (input: unknown) => unknown>(),
  shown: [] as { data: ToastOptions | undefined; title: unknown }[],
}));

vi.mock("@/client/lib/toast-list", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/client/lib/toast-list")>()),
  toastList: {
    dismiss: vi.fn(),
    show: (_kind: ToastKind, title: unknown, data?: ToastOptions) => {
      shown.push({ data, title });
      return shown.length;
    },
  },
}));

vi.mock("@/client/rpc/client", async () => {
  const answer = (route: string, input: unknown) => answers.get(route)?.(input);
  return {
    rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
      {},
      { call: answer, mutate: answer },
    ),
  };
});

const { lineText } = await import("@/client/lib/toast-list");
const { useDeleteProjectNow } = await import("./use-delete-project");

// Followed from the start, as the window follows them.
getDefaultStore().sub(draftsAtom, () => undefined);

const CHATS = ["Lisbon", "Tokyo", "Oslo"].map((title) => ({
  id: ChatIdSchema.parse(`2026-12-03-${title.toLowerCase()}`),
  title,
}));

const refuse = () => {
  throw new Error("in use");
};

/** The toast whose title is `title`, once it shows, with its line as text. */
async function toastSaying(title: string) {
  const found = await waitFor(() => {
    const each = shown.find((one) => one.title === title);
    expect(shown.map((one) => one.title)).toContain(title);
    return each;
  });
  const line = found?.data?.line;
  return {
    action: found?.data?.action,
    description: found?.data?.description,
    line: line && lineText(line),
  };
}

function deleteTravel({
  chats = CHATS,
  drafts = [],
  folderName,
  pauses = [],
}: Partial<ProjectDeleteChoice> = {}) {
  const client = new QueryClient();
  const { result } = renderHook(() => useDeleteProjectNow(), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  result.current(
    { id: "travel", name: "Travel" },
    { chats, drafts, folderName, pauses },
  );
}

/** Main's answer to a delete of every chat but one whose id has `kept` in it. */
function deletesAllBut(kept?: string) {
  answers.set("workspace.chats.delete", (input) => {
    // `as`: what the route takes.
    const { ids } = input as { ids: string[] };
    const failed = ids.filter((id) => kept !== undefined && id.includes(kept));
    return {
      deleted: ids.filter((id) => !failed.includes(id)),
      failed,
      listed: null,
      offer: "offer",
    };
  });
}

/** Three chats not yet started, the first two of them in the project. */
function writeDrafts() {
  resetDrafts(
    ["hotel", "packing", "roses"].map((id) => ({
      createdAt: 1,
      id,
      projectId: id === "roses" ? "garden" : "travel",
      updatedAt: 1,
      words: `About ${id}`,
    })),
  );
}

const draftsLeft = () =>
  getDefaultStore()
    .get(draftsAtom)
    .map(({ id }) => id);

/** Runs the toast's time out. */
async function runOut(title: string) {
  await toastSaying(title);
  const toast = shown.find((one) => one.title === title)?.data;
  Reflect.apply(toast?.onAutoClose ?? refuse, undefined, []);
}

/** Presses the toast's Undo. */
async function undo(title: string) {
  const { action } = await toastSaying(title);
  if (typeof action !== "object" || action === null || !("onClick" in action)) {
    throw new Error("The toast has no Undo");
  }
  Reflect.apply(action.onClick, undefined, []);
}

beforeEach(() => {
  getDefaultStore().set(deletedChatsAtom, new Map());
  getDefaultStore().set(discardingDraftsAtom, new Set<string>());
  resetDrafts();
  shown.length = 0;
  answers.clear();
  answers.set("workspace.projects.retire", () => null);
  answers.set("workspace.projects.restore", () => null);
  answers.set("workspace.chats.changeSchedule", () => ({ before: null }));
});

it("deletes the chats in one, under one toast that is up before main has answered", async () => {
  const asked = vi.fn(() => new Promise(() => undefined));
  answers.set("workspace.chats.delete", asked);
  deleteTravel();
  await toastSaying("Deleted “Travel” and 3 chats");
  expect(asked.mock.calls).toEqual([[{ ids: CHATS.map(({ id }) => id) }]]);
});

it("names the first chat that would not delete, and how many more", async () => {
  answers.set("workspace.chats.delete", refuse);
  deleteTravel();
  expect(await toastSaying("Couldn’t delete 3 chats")).toMatchObject({
    line: "Lisbon and 2 more",
  });
});

it("says which chat stayed, and that the folder did", async () => {
  answers.set("files.trashProjectFolder", refuse);
  deletesAllBut("oslo");
  deleteTravel({ folderName: "Travel" });
  expect(await toastSaying("Couldn’t delete a chat")).toMatchObject({
    line: "Oslo",
  });
  await waitFor(() => {
    expect(String(shown.at(-1)?.title)).toMatch(/^Couldn’t move the folder/);
  });
});

it("restores the project, its chats and its folder with one Undo, the folder once it is in the Trash", async () => {
  deletesAllBut();
  const trashed = withResolvers<{ journalId: string }>();
  answers.set("files.trashProjectFolder", () => trashed.promise);
  const restored: string[] = [];
  for (const route of [
    "workspace.projects.restore",
    "workspace.chats.undoDelete",
    "files.undo",
  ]) {
    answers.set(route, () => {
      restored.push(route);
      return { failed: [], listed: null };
    });
  }
  deleteTravel({ folderName: "Travel" });
  await undo("Deleted “Travel” and 3 chats");
  await waitFor(() => {
    expect(restored).toEqual([
      "workspace.projects.restore",
      "workspace.chats.undoDelete",
    ]);
  });
  trashed.resolve({ journalId: "folder" });
  await waitFor(() => {
    expect(restored.at(-1)).toBe("files.undo");
  });
});

it("deletes the project's drafts with its chats, once the toast's Undo is gone", async () => {
  deletesAllBut();
  writeDrafts();
  deleteTravel({ drafts: ["hotel", "packing"] });
  await toastSaying("Deleted “Travel”, 3 chats and 2 drafts");
  expect(getDefaultStore().get(discardingDraftsAtom)).toEqual(
    new Set(["hotel", "packing"]),
  );
  expect(draftsLeft()).toEqual(["hotel", "packing", "roses"]);

  await runOut("Deleted “Travel”, 3 chats and 2 drafts");
  await waitFor(() => {
    expect(draftsLeft()).toEqual(["roses"]);
  });
});

it("brings the drafts back with Undo, once the projects have theirs back", async () => {
  deletesAllBut();
  writeDrafts();
  const restored = withResolvers<null>();
  answers.set("workspace.projects.restore", () => restored.promise);
  deleteTravel({ drafts: ["hotel", "packing"] });
  await undo("Deleted “Travel”, 3 chats and 2 drafts");
  expect(getDefaultStore().get(discardingDraftsAtom).size).toBe(2);
  restored.resolve(null);
  await waitFor(() => {
    expect(getDefaultStore().get(discardingDraftsAtom).size).toBe(0);
  });
  expect(draftsLeft()).toEqual(["hotel", "packing", "roses"]);
});

it("keeps a draft written in since, in another window", async () => {
  deletesAllBut();
  writeDrafts();
  deleteTravel({ drafts: ["hotel", "packing"] });
  await toastSaying("Deleted “Travel”, 3 chats and 2 drafts");
  getDefaultStore().set(updateDraftAtom, {
    id: "packing",
    update: (draft) => ({ ...draft, words: "About packing light" }),
  });
  await runOut("Deleted “Travel”, 3 chats and 2 drafts");
  await waitFor(() => {
    expect(draftsLeft()).toEqual(["packing", "roses"]);
  });
});

it("says the drafts alone went, of a project with no chats", async () => {
  writeDrafts();
  deleteTravel({ chats: [], drafts: ["hotel"] });
  await runOut("Deleted “Travel” and 1 draft");
  await waitFor(() => {
    expect(draftsLeft()).toEqual(["packing", "roses"]);
  });
});

it("says once which chats Undo could not restore", async () => {
  deletesAllBut();
  answers.set("workspace.chats.undoDelete", () => ({
    failed: CHATS.slice(1).map(({ id }) => id),
    listed: null,
  }));
  deleteTravel();
  await undo("Deleted “Travel” and 3 chats");
  expect(await toastSaying("Couldn’t restore 2 chats")).toMatchObject({
    line: "Tokyo and 1 more",
  });
});

/**
 * Keeps each schedule as the changes asked of it leave it, on for every chat
 * but those named in `paused`, and answers the calls made in order. A pause
 * of the chat `refuses` names fails.
 */
function schedules({ paused = [] as string[], refuses = "" } = {}) {
  const calls: string[] = [];
  const isPaused = new Map(
    CHATS.map(({ title }) => [title, paused.includes(title)]),
  );
  for (const route of [
    "workspace.projects.retire",
    "workspace.projects.restore",
  ]) {
    answers.set(route, () => {
      calls.push(route.replace("workspace.projects.", ""));
      return null;
    });
  }
  answers.set("workspace.chats.changeSchedule", (input) => {
    // `as`: what the route takes.
    const { change, id } = input as { change: { kind: string }; id: string };
    const title = CHATS.find((chat) => chat.id === id)?.title ?? "";
    calls.push(`${change.kind} ${title}`);
    if (change.kind === "pause" && title === refuses) {
      throw new Error("disk full");
    }
    const before = { paused: isPaused.get(title) };
    isPaused.set(title, change.kind === "pause");
    return { before };
  });
  return calls;
}

it("pauses the schedules before the project goes, and Undo resumes only those it paused", async () => {
  // Oslo's was paused on another computer while the sheet was open.
  const calls = schedules({ paused: ["Oslo"] });
  deleteTravel({ chats: [], pauses: CHATS });
  await undo("Deleted “Travel”");
  await waitFor(() => {
    expect(calls).toEqual([
      "pause Lisbon",
      "pause Tokyo",
      "pause Oslo",
      "retire",
      "restore",
      "resume Lisbon",
      "resume Tokyo",
    ]);
  });
});

it("deletes nothing where a schedule can’t be paused, and resumes the ones it had", async () => {
  const calls = schedules({ refuses: "Tokyo" });
  deleteTravel({ chats: [], folderName: "Travel", pauses: CHATS });
  expect(await toastSaying("Couldn’t delete the project")).toMatchObject({
    description: "“Tokyo” couldn’t be paused.",
    line: "Travel",
  });
  expect(calls).toEqual([
    "pause Lisbon",
    "pause Tokyo",
    "pause Oslo",
    "resume Lisbon",
    "resume Oslo",
  ]);
});

it("resumes the schedules where the project itself would not delete", async () => {
  const calls = schedules();
  answers.set("workspace.projects.retire", refuse);
  deleteTravel({ chats: [], pauses: CHATS.slice(0, 1) });
  await toastSaying("Couldn’t delete the project");
  expect(calls).toEqual(["pause Lisbon", "resume Lisbon"]);
});

it("pauses a chat that would not delete, which Undo resumes", async () => {
  const calls = schedules();
  deletesAllBut("oslo");
  deleteTravel();
  await toastSaying("Couldn’t delete a chat");
  await undo("Deleted “Travel” and 3 chats");
  await waitFor(() => {
    expect(calls).toEqual(["retire", "pause Oslo", "restore", "resume Oslo"]);
  });
});

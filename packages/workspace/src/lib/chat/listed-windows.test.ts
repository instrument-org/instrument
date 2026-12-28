import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { type ListedGroup } from "../../schemas/group-layout";
import { StoreId } from "../../schemas/store-id";
import { listedWindows } from "./listed-windows";
import { recordingWorkspace } from "../../test/helpers/recording-workspace";

const workspace = recordingWorkspace();

const chat = ChatIdSchema.parse("plan-the-garden");
const [failed, working, done] = [
  StoreId.newSessionId(),
  StoreId.newSessionId(),
  StoreId.newSessionId(),
];

vi.mock("./children", () => ({
  listChildTasks: (_chat: string, keep: (id: string) => boolean) =>
    Promise.resolve(
      [failed, working, done].filter(keep).map((id) => ({
        id,
      })),
    ),
}));
vi.mock(import("./activity"), async (importOriginal) => ({
  ...(await importOriginal()),
  isWorking: (_workspace, _chat, session) => session === working,
}));
vi.mock(import("./tasks-elsewhere"), async (importOriginal) => ({
  ...(await importOriginal()),
  unstartedTasks: () => Promise.resolve([]),
  workingElsewhere: () => Promise.resolve(false),
}));
vi.mock(import("./task-status"), () => ({
  taskStatus: ({ sessionId }) =>
    Promise.resolve({
      kind: sessionId === done ? "done" : "failed",
      line: "",
    }),
}));

function groupOf(id: string, ...tabs: string[]): ListedGroup {
  return {
    focused: 0,
    group: { id },
    marks: { tab_failed: { failed: true } },
    sides: [
      {
        tabs: tabs.map((tab) => ({
          address: "instrument://task/one",
          id: tab,
          kind: "builtIn",
          title: "",
        })),
      },
    ],
    title: "guide.html",
  };
}

it("names a group by its file's own title, and marks the tabs on tasks that stopped", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "listed-windows-"));
  onTestFinished(() => fs.rm(dir, { force: true, recursive: true }));
  const guide = path.join(dir, "guide.html");
  await fs.writeFile(guide, "<title>Planting guide</title>");

  const [window] = await listedWindows(workspace, {
    leadFiles: { group_a: guide },
    taskTabs: {
      tab_done: { chat, task: done },
      tab_failed: { chat, task: failed },
      tab_working: { chat, task: working },
    },
    windows: [
      {
        groups: [
          groupOf("group_a", "tab_failed", "tab_working", "tab_done"),
          groupOf("group_b"),
        ],
      },
    ],
  });

  expect(window?.groups.map(({ marks, title }) => ({ marks, title }))).toEqual([
    {
      marks: { tab_failed: { stopped: true, failed: true } },
      title: "Planting guide",
    },
    { marks: { tab_failed: { failed: true } }, title: "guide.html" },
  ]);
});

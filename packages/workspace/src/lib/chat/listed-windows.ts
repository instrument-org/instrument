import { type ChatId } from "../../schemas/chat-id";
import { type StoreId } from "../../schemas/store-id";
import { type WindowTabAnswer } from "../../schemas/window-tab";
import { isWorking } from "./activity";
import { listChildTasks } from "./children";
import { computerFileTitles } from "./computer-titles";
import { taskStatus } from "./task-status";
import { unstartedTasks, workingElsewhere } from "./tasks-elsewhere";
import { type Workspace } from "../workspace";

type Windows = NonNullable<WindowTabAnswer["windows"]>;

/**
 * Every window's tab groups as a list of the tabs answers them, with what a
 * sidebar row shows that only the workspace knows: the title a group's file
 * gives itself (`leadFiles`), and which tabs' tasks stopped.
 */
export async function listedWindows(
  workspace: Workspace,
  {
    leadFiles = {},
    taskTabs = {},
    windows = [],
  }: Pick<WindowTabAnswer, "leadFiles" | "taskTabs" | "windows">,
): Promise<Windows> {
  const [titles, stopped] = await Promise.all([
    computerFileTitles([...new Set(Object.values(leadFiles))]),
    tabsOfStopped(workspace, taskTabs),
  ]);
  return windows.map((window) => ({
    ...window,
    groups: window.groups.map((group) => {
      const lead = leadFiles[group.group.id];
      const title = lead === undefined ? undefined : titles[lead];
      const marks = { ...group.marks };
      for (const { id } of group.sides.flatMap((side) => side.tabs)) {
        if (stopped.has(id)) {
          marks[id] = { ...marks[id], stopped: true };
        }
      }
      return {
        ...group,
        ...(Object.keys(marks).length === 0 ? {} : { marks }),
        ...(title === undefined ? {} : { title }),
      };
    }),
  }));
}

/** The tabs on a task whose last turn failed with no agent of its at work, by the tab's id. */
async function tabsOfStopped(
  workspace: Workspace,
  taskTabs: NonNullable<WindowTabAnswer["taskTabs"]>,
): Promise<Set<string>> {
  const named = Object.entries(taskTabs);
  const chats = [...new Set(named.map(([, { chat }]) => chat))];
  const stopped = new Set(
    (
      await Promise.all(
        chats.map((chat) =>
          stoppedTasks(
            workspace,
            chat,
            new Set(
              named.flatMap(([, each]) =>
                each.chat === chat ? [each.task] : [],
              ),
            ),
          ).catch(() => []),
        ),
      )
    ).flat(),
  );
  return new Set(
    named.flatMap(([tab, { task }]) => (stopped.has(task) ? [tab] : [])),
  );
}

/** Of a chat's tasks named, the ones that stopped, as their rows say (`ChildTask.status`). */
async function stoppedTasks(
  workspace: Workspace,
  chatId: ChatId,
  named: ReadonlySet<StoreId.Session>,
): Promise<StoreId.Session[]> {
  const [tasks, unstarted] = await Promise.all([
    listChildTasks(chatId, (id) => named.has(id)),
    unstartedTasks(chatId),
  ]);
  const started = await Promise.all(
    tasks.map(async ({ id: sessionId }) => {
      const working =
        isWorking(workspace, chatId, sessionId) ||
        (await workingElsewhere(workspace, chatId, sessionId));
      const status = working
        ? undefined
        : await taskStatus({ chatId, isRunning: false, sessionId });
      return status?.kind === "failed" ? [sessionId] : [];
    }),
  );
  return [
    ...started.flat(),
    ...unstarted.flatMap(({ status, task, working }) =>
      !working && status.kind === "failed" && named.has(task.id)
        ? [task.id]
        : [],
    ),
  ];
}

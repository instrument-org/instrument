import fs from "node:fs/promises";
import path from "node:path";

import { afterEach, expect, it, onTestFinished } from "vitest";

import { ChatIdSchema } from "../schemas/chat-id";
import { SessionMessage } from "../schemas/session/message";
import { StoreId } from "../schemas/store-id";
import { createMockChatConfig } from "../test/helpers/mock-chat-config";
import { writeBaseline, writeMessage } from "../test/helpers/told-history";
import { writeWorkspaceRecord } from "../test/helpers/workspace-record";
import { setChatSchedule } from "./chat-settings";
import { setChatProject } from "./chat/chats";
import { createProject, updateProject } from "./chat/projects";
import { saveNote, type WakePart } from "./chat/wake-queue";
import { ensureChatSession } from "./create-session";
import { forgetMemory, memoryDir, saveMemory } from "./memory/store";
import { shellPath } from "./workspace-fs-layout";
import { workspacePlaces } from "./workspace-places";
import { STUB_TRASH } from "../test/helpers/stub-trash";

afterEach(async () => {
  await forgetMemory(memoryDir(), "home-town", { trash: STUB_TRASH });
});

const RUN: WakePart = {
  data: { by: "schedule", due: 0, name: "Weather", timeZone: "UTC" },
  type: "data-scheduledRun",
};

/** A chat told of its computer and an empty memory, and the message a wake of it starts a turn with. */
async function told(name: string) {
  const { chatId, services } = createMockChatConfig(ChatIdSchema.parse(name));
  await writeWorkspaceRecord(workspacePlaces().rootDir);
  const sessionId = (await ensureChatSession(chatId))._unsafeUnwrap().id;
  await writeBaseline(chatId, sessionId, {
    apps: {
      notes: {
        connected: true,
        fingerprint: "one",
        name: "Notes",
      },
    },
  });
  const wake = async (part: WakePart) => {
    const message = await saveNote(chatId, sessionId, part, {
      services,
    });
    return { message, types: message.parts.map(({ type }) => type) };
  };
  return { chatId, sessionId, wake };
}

it("starts a scheduled run with what changed since the session was last told, once", async () => {
  const { chatId, sessionId, wake } = await told("run-notes-changed");
  await writeMessage(chatId, sessionId, "user", [
    { data: { date: "2020-01-02" }, type: "data-dateChange" },
    { data: { computer: "Another computer" }, type: "data-environmentChange" },
  ]);
  await saveMemory(memoryDir(), {
    name: "home-town",
    text: "The user lives in Oakridge.",
  });

  const { message, types } = await wake(RUN);

  // The run first: its bubble opens the turn, over any note that draws a row.
  expect(types).toEqual([
    "data-scheduledRun",
    "data-dateChange",
    "data-environmentChange",
    "data-memory",
    "data-appEvent",
  ]);
  const read = SessionMessage.toUIMessages([message])
    .flatMap(({ parts }) => parts)
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n");
  expect(read).toContain("home-town: The user lives in Oakridge.");
  // Nobody wrote anything for the agent to answer.
  expect(read).toContain("It is only so you know: carry on with the run.");
  expect(read).not.toContain("answer what the user wrote");

  expect((await wake(RUN)).types).toEqual(["data-scheduledRun"]);
});

it("leaves the notes off a nudge and off any other wake", async () => {
  const { wake } = await told("run-notes-other-wakes");
  await saveMemory(memoryDir(), {
    name: "home-town",
    text: "The user lives in Oakridge.",
  });

  expect(
    (await wake({ ...RUN, data: { ...RUN.data, nudge: 1 } } as WakePart)).types,
  ).toEqual(["data-scheduledRun"]);
  expect(
    (
      await wake({
        data: {
          events: [
            {
              sessionId: StoreId.newSessionId(),
              status: "done",
              title: "Prices",
            },
          ],
        },
        type: "data-taskEvent",
      })
    ).types,
  ).toEqual(["data-taskEvent"]);
});

// A run that starts fresh reads nothing of the messages before it but what was
// typed, so what stands is on its own message whether or not it changed.
it("puts the workspace's instructions and the chat's folder skills on every run, said once", async () => {
  const { chatId, wake } = await told("run-notes-standing");
  const root = workspacePlaces().rootDir;
  const instructions = path.join(root, "AGENTS.md");
  await fs.writeFile(instructions, "Prices are in euros.");
  onTestFinished(() => fs.rm(instructions));
  const folder = path.join(root, "Standing");
  const skill = path.join(folder, ".agents", "skills", "price-table");
  await fs.mkdir(skill, { recursive: true });
  await fs.writeFile(
    path.join(skill, "SKILL.md"),
    "---\nname: price-table\ndescription: Lays prices out as a table.\n---\nUse two columns.\n",
  );
  const project = await createProject({ folder, name: "Standing" });
  await setChatProject(chatId, project.id);

  const runs = [(await wake(RUN)).message, (await wake(RUN)).message];

  for (const run of runs) {
    const read = SessionMessage.toUIMessages([run])
      .flatMap(({ parts }) => parts)
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n");
    expect(read).toContain("Prices are in euros.");
    expect(read).toContain("Lays prices out as a table.");
    expect(read).toContain('filed under the project "Standing"');
  }
  expect(
    SessionMessage.toUIMessages(runs)
      .at(-1)
      ?.parts.filter((part) => part.type === "text"),
  ).toHaveLength(1);
});

it("carries on a run the person asks for with what changed since it stopped", async () => {
  const { wake } = await told("run-notes-carried-on");
  await saveMemory(memoryDir(), {
    name: "home-town",
    text: "The user lives in Oakridge.",
  });

  expect(
    (
      await wake({
        ...RUN,
        data: { ...RUN.data, by: "person", nudge: 1 },
      } as WakePart)
    ).types,
  ).toContain("data-memory");
});

it("tells a scheduled run its project's folder moved, and that the project was deleted, once each", async () => {
  const { chatId, wake } = await told("run-notes-project");
  const projects = path.join(workspacePlaces().rootDir, "Moving");
  const [before, after] = ["Seed order", "Seed order 2027"].map((name) =>
    path.join(projects, name),
  ) as [string, string];
  await fs.mkdir(before, { recursive: true });
  const project = await createProject({ folder: before, name: "Seed order" });
  await setChatProject(chatId, project.id);

  const runs: SessionMessage.WithParts[] = [];
  /** What the model reads of the chat's project on a run that starts now. */
  const run = async () => {
    runs.push((await wake(RUN)).message);
    return SessionMessage.toUIMessages(runs)
      .at(-1)
      ?.parts.flatMap((part) => (part.type === "text" ? [part.text] : []))
      .filter((text) => text.includes("project"));
  };

  expect(await run()).toEqual([
    expect.stringContaining(`${shellPath(before)}/`),
  ]);
  expect(await run()).toEqual([]);
  await fs.rename(before, after);
  await updateProject(project.id, { folder: after });
  const moved = await run();
  expect(moved).toEqual([
    expect.stringContaining(
      `Before, its folder was \`${shellPath(before)}/\`, which is gone; save nothing there.`,
    ),
  ]);
  expect(moved?.[0]).toContain(`Its folder is \`${shellPath(after)}/\``);
  expect(await run()).toEqual([]);
  await updateProject(project.id, { retired: true });
  await fs.rm(after, { recursive: true });
  expect(await run()).toEqual([
    expect.stringContaining(
      `This chat has no project now: "Seed order" was deleted. Its folder, \`${shellPath(after)}/\`, is gone; save nothing there.`,
    ),
  ]);
  expect(await run()).toEqual([]);
});

it("tells a chat its schedule once, again when it changes, and that it was taken off", async () => {
  const { chatId, wake } = await told("run-notes-schedule");
  const messages: SessionMessage.WithParts[] = [];
  /** What the model reads of the chat's schedule on a turn that starts now. */
  const read = async () => {
    messages.push((await wake(RUN)).message);
    return SessionMessage.toUIMessages(messages)
      .at(-1)
      ?.parts.flatMap((part) => (part.type === "text" ? [part.text] : []))
      .filter((text) =>
        /has a schedule|runs on a schedule|no schedule now/.test(text),
      );
  };
  const schedule = {
    name: "Seed prices",
    paused: false,
    rule: { start: "2099-01-05T09:00:00", timeZone: "America/Chicago" },
    runsOn: workspacePlaces().deviceId,
  };

  expect(await read()).toEqual([]);
  (await setChatSchedule(chatId, schedule))._unsafeUnwrap();
  expect(await read()).toEqual([
    expect.stringContaining(
      '"Seed prices" (Once, Jan 5 at 9:00 AM). Next run: Mon, Jan 5, 2099, 9:00 AM CST, the last one.',
    ),
  ]);
  expect(await read()).toEqual([]);
  (
    await setChatSchedule(chatId, { ...schedule, paused: true })
  )._unsafeUnwrap();
  expect(await read()).toEqual([expect.stringContaining("It is paused")]);
  (await setChatSchedule(chatId, null))._unsafeUnwrap();
  expect(await read()).toEqual([
    expect.stringContaining("This chat has no schedule now."),
  ]);
  expect(await read()).toEqual([]);
});

it("claims no more of a project's old folder than is so", async () => {
  const { chatId, wake } = await told("run-notes-project-kept");
  const projects = path.join(workspacePlaces().rootDir, "Kept");
  const [old, drive] = [
    path.join(projects, "Seeds"),
    path.join(projects, "Drive", "Seeds"),
  ];
  const folders = [old, path.join(projects, "Seeds 2"), drive];
  for (const folder of folders) {
    await fs.mkdir(folder, { recursive: true });
  }
  const project = await createProject({ folder: old, name: "Seeds" });
  const other = await createProject({ folder: folders[1], name: "Tools" });
  await setChatProject(chatId, project.id);
  const was = async () => {
    const { message } = await wake(RUN);
    return message.parts.find((part) => part.type === "data-project")?.data.was;
  };

  expect(await was()).toBeUndefined();
  // The person chose another folder, and the old one stays where it was.
  await updateProject(project.id, { folder: drive });
  expect(await was()).toEqual({ folder: shellPath(old), name: "Seeds" });
  expect(await was()).toBeUndefined();
  // Its drive is not connected, which is not known to be gone.
  await fs.rm(path.dirname(drive), { recursive: true });
  await updateProject(project.id, { folder: old, name: "Seed list" });
  expect(await was()).toEqual({ name: "Seeds" });
  // Deleted, which leaves its folder on disk.
  await updateProject(project.id, { retired: true });
  expect(await was()).toEqual({ folder: shellPath(old), name: "Seed list" });
  await updateProject(project.id, { retired: false });
  expect(await was()).toBeUndefined();
  // Filed elsewhere, then nowhere, by the person.
  await setChatProject(chatId, other.id);
  expect(await was()).toBeUndefined();
  await setChatProject(chatId, null);
  expect(await was()).toBeUndefined();
});

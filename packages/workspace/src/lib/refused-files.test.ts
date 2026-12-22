import { describe, expect, it } from "vitest";

import { isRecordPath } from "./refused-files";

describe("isRecordPath", () => {
  const data = (...names: string[]) =>
    ["", "Users", "sam", "Instrument", ".instrument", ...names].join("/");

  it.each([
    ["the person's own file", "/Users/sam/Instrument/Reports/q3.pdf", false],
    ["the workspace's identity", data("workspace.json"), true],
    ["the person's preferences", data("preferences.json"), true],
    ["the usage record", data("ai-usage.db"), true],
    ["the window's tabs", data("window", "chat.db"), true],
    ["a chat's database", data("chats", "c", "chat.db"), true],
    ["a chat's settings", data("chats", "c", "settings.json"), true],
    ["a chat's handoff notes", data("chats", "c", "handoff-notes.md"), true],
    ["the chats folder itself", data("chats"), true],
    ["what a chat was sent", data("chats", "c", "attachments", "a.png"), false],
    ["a chat's attachments folder", data("chats", "c", "attachments"), false],
    [
      "a record named from inside the attachments",
      data("chats", "c", "attachments", "..", "chat.db"),
      true,
    ],
    ["a draft", data("drafts", "2026-10-14", "DRAFT.md"), false],
    [
      "a record folder inside a draft's folder",
      data("drafts", "d", ".instrument", "settings.json"),
      true,
    ],
    [
      "a project in Projects",
      "/Users/sam/Instrument/Projects/Home/AGENTS.md",
      false,
    ],
    [
      "what a build left in the folder projects were hidden in",
      data("projects", "Home", "instructions.md"),
      true,
    ],
    ["a skill in Skills", "/Users/sam/Instrument/Skills/brief/SKILL.md", false],
    [
      "what a build left in the folder skills were hidden in",
      data("skills", "brief", "SKILL.md"),
      true,
    ],
    ["an app in Apps", "/Users/sam/Instrument/Apps/Linear/APP.md", false],
    [
      "what a build left in the folder apps were hidden in",
      data("apps", "linear", "app.json"),
      true,
    ],
    ["a memory in Memory", "/Users/sam/Instrument/Memory/no-stevia.md", false],
    [
      "what a build left in the folder memories were hidden in",
      data("memory", "no-stevia.md"),
      true,
    ],
    ["what a migration set aside", data(".pre-chats", "x", "task.db"), true],
    ["a 1.x task's records", "/Users/sam/tasks/t/.instrument/task.db", true],
    [
      "the folder's name in another case",
      "/Users/sam/Instrument/.INSTRUMENT/workspace.json",
      true,
    ],
    [
      "a person's folder in another case",
      data("Chats", "c", "attachments", "a.png"),
      true,
    ],
    [
      "a path spelled with backslashes",
      "C:\\Users\\sam\\Instrument\\.instrument\\chats\\c\\chat.db",
      true,
    ],
    [
      "an attachment spelled with backslashes",
      "C:\\Users\\sam\\Instrument\\.instrument\\chats\\c\\attachments\\a.png",
      false,
    ],
  ])("%s: %s is a record %s", (_case, hostPath, record) => {
    expect(isRecordPath(hostPath)).toBe(record);
  });

  // Windows drops the dots and spaces that end a name, so each of these
  // opens the workspace's `.instrument`; elsewhere each is a name of its own.
  it.each([
    "C:\\Users\\sam\\Instrument\\.instrument.\\chats\\c\\chat.db",
    "C:\\Users\\sam\\Instrument\\.instrument \\chats\\c\\chat.db",
    "C:\\Users\\sam\\Instrument\\.INSTRUMENT. .\\workspace.json",
    "C:/Users/sam/Instrument/.instrument../preferences.json",
  ])("reads %s as a record on Windows only", (hostPath) => {
    expect(isRecordPath(hostPath, "win32")).toBe(true);
    expect(isRecordPath(hostPath, "darwin")).toBe(false);
  });
});

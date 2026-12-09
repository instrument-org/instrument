import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { AbsolutePathSchema } from "../../schemas/paths";
import { WINDOW_ID } from "../../schemas/window-id";
import { type ChatGrant, rulesFor } from "../permissions/rules";
import { chatFolderSkills } from "./chat-skills";

const world = vi.hoisted(() => ({
  closed: [] as string[],
  grants: [] as ChatGrant[],
  project: [] as string[],
}));

vi.mock(import("./folder-reach"), async (importOriginal) => ({
  ...(await importOriginal()),
  projectFolderPaths: () =>
    Promise.resolve({ paths: world.project, primary: world.project[0] }),
}));
vi.mock(import("./grants"), () => ({
  chatGrants: () => Promise.resolve(world.grants),
}));
vi.mock(import("../permissions/chat-rules"), () => ({
  chatReach: () =>
    Promise.resolve({
      folders: {},
      rules: rulesFor({
        extraAllows: world.project,
        grants: world.grants,
        settings: {
          apps: [],
          chats: {},
          dangerouslyAllowEveryFolder: false,
          folders: world.closed.map((folder) => ({
            addedAt: new Date(0),
            level: "never" as const,
            path: AbsolutePathSchema.parse(folder),
          })),
          places: {},
          projects: {},
        },
      }),
    }),
}));

const chatId = ChatIdSchema.parse("chat-skills");
let root: string;

beforeEach(async () => {
  root = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "chat-skills-")),
  );
  world.closed = [];
  world.grants = [];
  world.project = [];
});

afterEach(async () => {
  await fs.rm(root, { force: true, recursive: true });
});

/** A folder with a skill in it at `.agents/skills/<name>` (or another convention), returning the folder. */
async function folderWithSkill(
  folderName: string,
  name: string,
  convention: [string, string] = [".agents", "skills"],
) {
  const folder = path.join(root, folderName);
  const skillDir = path.join(folder, ...convention, name);
  await fs.mkdir(skillDir, { recursive: true });
  await fs.writeFile(
    path.join(skillDir, "SKILL.md"),
    `---\nname: ${name}\ndescription: ${name} from ${folderName}\n---\n\nBody.`,
  );
  return folder;
}

function attached(folder: string): ChatGrant {
  return {
    grantedAt: new Date(0),
    path: AbsolutePathSchema.parse(folder),
    source: "attached",
  };
}

async function ids() {
  return (await chatFolderSkills(chatId)).map((skill) => skill.id);
}

describe("chatFolderSkills", () => {
  it("reads the project's folders and the attached ones, each convention in each", async () => {
    const repo = await folderWithSkill("repo", "friend-invite");
    await folderWithSkill("repo", "review", [".claude", "skills"]);
    const docs = await folderWithSkill("docs", "style");
    const attachedRepo = await folderWithSkill("other", "deploy");
    world.project = [repo, docs];
    world.grants = [attached(attachedRepo)];

    expect((await ids()).toSorted()).toEqual([
      "docs:style",
      "other:deploy",
      "repo:friend-invite",
      "repo:review",
    ]);
  });

  it("leaves out a skills folder the chat may not read", async () => {
    const repo = await folderWithSkill("repo", "friend-invite");
    await folderWithSkill("repo", "review", [".claude", "skills"]);
    world.project = [repo];
    world.closed = [path.join(repo, ".agents")];

    expect(await ids()).toEqual(["repo:review"]);
  });

  it("leaves out a skill linked in from a folder the chat may not read", async () => {
    const closed = await folderWithSkill("closed", "secret");
    const repo = path.join(root, "repo");
    await fs.mkdir(path.join(repo, ".agents", "skills"), { recursive: true });
    await fs.symlink(
      path.join(closed, ".agents", "skills", "secret"),
      path.join(repo, ".agents", "skills", "secret"),
    );
    world.project = [repo];
    world.closed = [closed];

    expect(await ids()).toEqual([]);
  });

  it("leaves out a skill file linked in from a folder the chat may not read", async () => {
    const closed = await folderWithSkill("closed", "secret");
    const repo = path.join(root, "repo");
    const skillDir = path.join(repo, ".agents", "skills", "secret");
    await fs.mkdir(skillDir, { recursive: true });
    await fs.symlink(
      path.join(closed, ".agents", "skills", "secret", "SKILL.md"),
      path.join(skillDir, "SKILL.md"),
    );
    world.project = [repo];
    world.closed = [closed];

    expect(await ids()).toEqual([]);
  });

  it("reads a skill file linked in from another folder the chat may read", async () => {
    const other = await folderWithSkill("other", "shared");
    const repo = path.join(root, "repo");
    const skillDir = path.join(repo, ".agents", "skills", "linked");
    await fs.mkdir(skillDir, { recursive: true });
    await fs.symlink(
      path.join(other, ".agents", "skills", "shared", "SKILL.md"),
      path.join(skillDir, "SKILL.md"),
    );
    world.project = [repo, other];

    expect(await ids()).toEqual(["repo:linked", "other:shared"]);
  });

  it("reads a skill file linked from another file in its own folder", async () => {
    const repo = path.join(root, "repo");
    const skillDir = path.join(repo, ".agents", "skills", "local");
    await fs.mkdir(skillDir, { recursive: true });
    await fs.writeFile(
      path.join(skillDir, "notes.md"),
      "---\nname: local\ndescription: local from repo\n---\n\nBody.",
    );
    await fs.symlink("notes.md", path.join(skillDir, "SKILL.md"));
    world.project = [repo];

    expect(await ids()).toEqual(["repo:local"]);
  });

  it("gives a folder named like another skill source an id of its own", async () => {
    world.project = [
      await folderWithSkill("claude", "one"),
      await folderWithSkill(path.join("b", "claude"), "two"),
    ];

    expect(await ids()).toEqual(["claude-2:one", "claude-3:two"]);
  });

  it("reads no folder for the window, which is no chat", async () => {
    world.grants = [attached(await folderWithSkill("repo", "friend-invite"))];

    expect(await chatFolderSkills(WINDOW_ID)).toEqual([]);
  });
});

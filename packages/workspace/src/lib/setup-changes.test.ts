import { createMemoryAppsConfig } from "./apps/memory-config";
import { mkdtempSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  MEMORY_FOLDER_NAME,
  SKILLS_FOLDER_NAME,
  PROJECT_FILE_NAME,
  PROJECTS_FOLDER_NAME,
} from "../constants";
import {
  AbsolutePathSchema,
  WorkDirSchema,
  WorkspaceDirSchema,
} from "../schemas/paths";
import { MountedFolder } from "../schemas/mounted-folder";
import { StoreId } from "../schemas/store-id";
import { ChatIdSchema } from "../schemas/chat-id";
import {
  createMockChatConfigForDir,
  MOCK_WORKSPACE_DIRS,
} from "../test/helpers/mock-chat-config";
import { createProject, projectPrimaryFolders } from "./chat/projects";
import { memoryDir, saveMemory } from "./memory/store";
import {
  beginSetupChangeTracking,
  consumeSetupChanges,
  recordSetupTouch,
} from "./setup-changes";
import { toolFs } from "./tool-fs";
import { withTurnContext } from "./turn-context";
import { buildWorkspaceFsLayout, shellPath } from "./workspace-fs-layout";
import { usePlaces } from "../test/helpers/use-places";

const apps = createMemoryAppsConfig();

createMockChatConfigForDir(`${MOCK_WORKSPACE_DIRS.chats}/setup-changes`);

// The shared mock workspace root is a real directory every test file's
// process sees, and this suite writes skills into it, so it needs its own.
const rootDir = mkdtempSync(path.join(os.tmpdir(), "setup-changes-"));
usePlaces({
  rootDir: WorkspaceDirSchema.parse(rootDir),
});

const skillsDir = path.join(rootDir, SKILLS_FOLDER_NAME);
const turn = {
  id: ChatIdSchema.parse("setup-changes"),
  sessionId: StoreId.newSessionId(),
};

afterEach(async () => {
  await fs.rm(skillsDir, { force: true, recursive: true });
  await fs.rm(path.join(rootDir, MEMORY_FOLDER_NAME), {
    force: true,
    recursive: true,
  });
});

/** The agent's own filesystem, the one its shell and file tools write through. */
async function agentFs({ folders }: { folders?: string[] } = {}) {
  const files = await toolFs(
    // The chat's, which keeps the memories.
    buildWorkspaceFsLayout({
      keepsMemory: true,
      chatHostRoot: WorkDirSchema.parse(path.join(rootDir, "work")),
      ...(folders && {
        folders: Object.fromEntries(
          folders.map((folder, index) => [
            `folder-${index}`,
            {
              access: "read-write" as const,
              id: MountedFolder.IdSchema.parse(`folder-${index}`),
              path: AbsolutePathSchema.parse(folder),
            },
          ]),
        ),
      }),
    }),
    { projectFolders: await projectPrimaryFolders() },
  );
  const at = (...segments: string[]) =>
    shellPath(path.join(skillsDir, ...segments));
  return { at, fs: files.fs };
}

describe("consumeSetupChanges", () => {
  it("reads skills added, changed and removed off the turn's own writes", async () => {
    await writeSkill("tidy");
    await writeSkill("stale");
    const agent = await agentFs();
    beginSetupChangeTracking(turn);

    await withTurnContext(turn, async () => {
      await agent.fs.mkdir(agent.at("brief"), { recursive: true });
      await agent.fs.writeFile(agent.at("brief", "SKILL.md"), skill("brief"));
      // A script beside the instructions is a change to the skill too.
      await agent.fs.writeFile(agent.at("tidy", "run.sh"), "echo tidy\n");
      await agent.fs.rm(agent.at("stale"), { recursive: true });
    });

    await expect(consumeSetupChanges(apps, turn)).resolves
      .toMatchInlineSnapshot(`
      [
        {
          "change": "added",
          "kind": "skill",
          "name": "brief",
          "skill": {
            "description": "brief",
          },
        },
        {
          "change": "removed",
          "kind": "skill",
          "name": "stale",
        },
        {
          "change": "changed",
          "kind": "skill",
          "name": "tidy",
          "skill": {
            "edits": [],
          },
        },
      ]
    `);
  });

  it("says what changed in a skill over the whole turn, however many writes it took", async () => {
    await writeSkill("tidy");
    const agent = await agentFs();
    beginSetupChangeTracking(turn);

    await withTurnContext(turn, async () => {
      const file = agent.at("tidy", "SKILL.md");
      const text = await agent.fs.readFile(file);
      await agent.fs.writeFile(file, text.replace("Body.", "Draft."));
      await agent.fs.writeFile(
        file,
        text
          .replace("description: tidy", "description: Tidy the desk")
          .replace("Body.", "Wipe it down. Put pens away."),
      );
    });

    await expect(consumeSetupChanges(apps, turn)).resolves.toMatchObject([
      {
        name: "tidy",
        skill: {
          edits: [
            { after: "Tidy the desk", before: "tidy" },
            { after: "Wipe it down.", before: "Body." },
            { after: "Put pens away." },
          ],
        },
      },
    ]);
  });

  it("reports nothing for a turn that wrote nothing, or was never tracked", async () => {
    await writeSkill("tidy");
    beginSetupChangeTracking(turn);
    await expect(consumeSetupChanges(apps, turn)).resolves.toEqual([]);
    await expect(consumeSetupChanges(apps, turn)).resolves.toEqual([]);
  });

  it("leaves out what someone else changed while the turn ran", async () => {
    await writeSkill("tidy");
    const agent = await agentFs();
    beginSetupChangeTracking(turn);

    // The person, or another chat: a write with no part in this turn.
    await writeSkill("from-finder");
    await fs.rm(path.join(skillsDir, "tidy"), { recursive: true });
    await withTurnContext(turn, () =>
      agent.fs.writeFile(agent.at("mine", "SKILL.md"), skill("mine")),
    );

    await expect(consumeSetupChanges(apps, turn)).resolves.toEqual([
      {
        change: "added",
        kind: "skill",
        name: "mine",
        skill: { description: "mine" },
      },
    ]);
  });

  it("credits a write only to the session that made it", async () => {
    const other = { ...turn, sessionId: StoreId.newSessionId() };
    const agent = await agentFs();
    beginSetupChangeTracking(turn);
    beginSetupChangeTracking(other);

    await withTurnContext(turn, () =>
      agent.fs.writeFile(agent.at("brief", "SKILL.md"), skill("brief")),
    );

    await expect(consumeSetupChanges(apps, other)).resolves.toEqual([]);
    await expect(consumeSetupChanges(apps, turn)).resolves.toEqual([
      {
        change: "added",
        kind: "skill",
        name: "brief",
        skill: { description: "brief" },
      },
    ]);
  });

  it("leaves a change a program's turn only saw to the turn that wrote it", async () => {
    const other = { ...turn, sessionId: StoreId.newSessionId() };
    const agent = await agentFs();
    beginSetupChangeTracking(turn);
    beginSetupChangeTracking(other);
    const since = Date.now();

    // While this turn's program runs, another chat edits one skill with its
    // file tools and the person adds another.
    await withTurnContext(other, () =>
      agent.fs.writeFile(agent.at("brief", "SKILL.md"), skill("brief")),
    );
    await writeSkill("from-finder");
    // What the program's before-and-after comparison then sees.
    withTurnContext(turn, () => {
      for (const name of ["brief", "from-finder"]) {
        recordSetupTouch({
          existedBefore: false,
          kind: "skill",
          name,
          seenSince: since,
        });
      }
    });

    await expect(consumeSetupChanges(apps, turn)).resolves.toEqual([
      {
        change: "added",
        kind: "skill",
        name: "from-finder",
        skill: { description: "from-finder" },
      },
    ]);
    await expect(consumeSetupChanges(apps, other)).resolves.toEqual([
      {
        change: "added",
        kind: "skill",
        name: "brief",
        skill: { description: "brief" },
      },
    ]);
  });

  it("drops a write that arrives after its turn ended", async () => {
    beginSetupChangeTracking(turn);
    let release: (() => void) | undefined;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    // A continuation still running inside the finished turn's context. The
    // next turn on the session shares its chat and session, so only the turn
    // id keeps this write off that turn's report.
    const late = withTurnContext(turn, async () => {
      await blocked;
      recordSetupTouch({ existedBefore: false, kind: "skill", name: "brief" });
    });
    await consumeSetupChanges(apps, turn);

    beginSetupChangeTracking(turn);
    await writeSkill("brief");
    release?.();
    await late;

    await expect(consumeSetupChanges(apps, turn)).resolves.toEqual([]);
  });

  it("reports each skill when the turn empties the folder", async () => {
    await writeSkill("one");
    await writeSkill("two");
    const agent = await agentFs();
    beginSetupChangeTracking(turn);

    // What `rm -rf "$SKILLS"/*` hands the filesystem: the glob is the
    // shell's, so each skill arrives as its own path.
    await withTurnContext(turn, async () => {
      for (const name of await agent.fs.readdir(shellPath(skillsDir))) {
        await agent.fs.rm(agent.at(name), { force: true, recursive: true });
      }
    });

    await expect(consumeSetupChanges(apps, turn)).resolves.toEqual([
      { change: "removed", kind: "skill", name: "one" },
      { change: "removed", kind: "skill", name: "two" },
    ]);
  });

  it("names a skill copied into the folder after what was copied", async () => {
    await writeSkill("existing");
    const agent = await agentFs();
    const source = path.join(rootDir, "work", "drafted");
    await fs.mkdir(source, { recursive: true });
    await fs.writeFile(path.join(source, "SKILL.md"), skill("drafted"));
    beginSetupChangeTracking(turn);

    await withTurnContext(turn, () =>
      agent.fs.cp(shellPath(source), agent.at("drafted"), { recursive: true }),
    );

    await expect(consumeSetupChanges(apps, turn)).resolves.toEqual([
      {
        change: "added",
        kind: "skill",
        name: "drafted",
        skill: { description: "drafted" },
      },
    ]);
  });

  it("reads a memory saved, replaced or forgotten by what is on disk after", async () => {
    await saveMemory(memoryDir(), {
      name: "pacific-time",
      text: "You are on Pacific time.",
    });
    await saveMemory(memoryDir(), { name: "no-stevia", text: "No stevia." });
    beginSetupChangeTracking(turn);

    await withTurnContext(turn, async () => {
      await saveMemory(memoryDir(), {
        name: "mornings",
        text: "Mornings are best.",
      });
      recordSetupTouch({
        existedBefore: false,
        kind: "memory",
        name: "mornings",
      });
      recordSetupTouch({
        existedBefore: true,
        kind: "memory",
        name: "pacific-time",
      });
      await fs.rm(path.join(memoryDir(), "no-stevia.md"));
      recordSetupTouch({
        existedBefore: true,
        kind: "memory",
        name: "no-stevia",
      });
    });

    await expect(consumeSetupChanges(apps, turn)).resolves.toEqual([
      { change: "added", kind: "memory", name: "mornings" },
      { change: "removed", kind: "memory", name: "no-stevia" },
      { change: "changed", kind: "memory", name: "pacific-time" },
    ]);
  });
});

describe("the workspace's top level as a folder of the chat's", () => {
  // As it is when the output folder is the workspace itself.
  it("reads a project's instructions and memories the agent's shell wrote there", async () => {
    try {
      const travel = await createProject({ name: "Travel" });
      const agent = await agentFs({ folders: [rootDir] });
      const at = (...segments: string[]) =>
        shellPath(path.join(rootDir, ...segments));
      beginSetupChangeTracking(turn);

      await withTurnContext(turn, async () => {
        await agent.fs.writeFile(
          at(PROJECTS_FOLDER_NAME, "Travel", PROJECT_FILE_NAME),
          "Aisle seats.\n",
        );
        await agent.fs.mkdir(at(MEMORY_FOLDER_NAME), { recursive: true });
        await agent.fs.writeFile(
          at(MEMORY_FOLDER_NAME, "mornings.md"),
          "Mornings are best.\n",
        );
      });

      await expect(consumeSetupChanges(apps, turn)).resolves.toEqual([
        { change: "added", kind: "memory", name: "mornings" },
        {
          change: "changed",
          id: travel.id,
          instructions: true,
          kind: "project",
          name: "Travel",
        },
      ]);
    } finally {
      await fs.rm(path.join(rootDir, PROJECTS_FOLDER_NAME), {
        force: true,
        recursive: true,
      });
    }
  });

  // A project's folder is where its lasting files go, so a file saved there
  // changes nothing about the project, with its AGENTS.md or without; and a
  // folder made in Projects/ is no project.
  it("says nothing of files saved into a project's folder, or a folder made in Projects/", async () => {
    try {
      await createProject({ name: "Trip" });
      await createProject({ instructions: "Aisle seats.", name: "Tour" });
      const agent = await agentFs({ folders: [rootDir] });
      const at = (...segments: string[]) =>
        shellPath(path.join(rootDir, ...segments));
      beginSetupChangeTracking(turn);

      await withTurnContext(turn, async () => {
        await agent.fs.writeFile(
          at(PROJECTS_FOLDER_NAME, "Trip", "itinerary.pdf"),
          "pdf",
        );
        await agent.fs.mkdir(at(PROJECTS_FOLDER_NAME, "Tour", "receipts"));
        await agent.fs.writeFile(
          at(PROJECTS_FOLDER_NAME, "Tour", "receipts", "hotel.pdf"),
          "pdf",
        );
        await agent.fs.mkdir(at(PROJECTS_FOLDER_NAME, "Garden"));
      });

      await expect(consumeSetupChanges(apps, turn)).resolves.toEqual([]);
    } finally {
      await fs.rm(path.join(rootDir, PROJECTS_FOLDER_NAME), {
        force: true,
        recursive: true,
      });
    }
  });

  it("reads a project's instructions taken away, or its folder removed, as a change", async () => {
    try {
      await createProject({ instructions: "Early starts.", name: "Hiking" });
      await createProject({ name: "Climbing" });
      const agent = await agentFs({ folders: [rootDir] });
      const at = (...segments: string[]) =>
        shellPath(path.join(rootDir, ...segments));
      beginSetupChangeTracking(turn);

      await withTurnContext(turn, async () => {
        await agent.fs.rm(
          at(PROJECTS_FOLDER_NAME, "Hiking", PROJECT_FILE_NAME),
        );
        await agent.fs.rm(at(PROJECTS_FOLDER_NAME, "Climbing"), {
          recursive: true,
        });
      });

      await expect(consumeSetupChanges(apps, turn)).resolves.toMatchObject([
        { change: "changed", kind: "project", name: "Climbing" },
        { change: "changed", kind: "project", name: "Hiking" },
      ]);
    } finally {
      await fs.rm(path.join(rootDir, PROJECTS_FOLDER_NAME), {
        force: true,
        recursive: true,
      });
    }
  });
});

describe("the instructions every chat follows", () => {
  it("reads the file written at the workspace's top level as a change, and no other file there", async () => {
    const agent = await agentFs({ folders: [rootDir] });
    const write = (name: string) =>
      withTurnContext(turn, () =>
        agent.fs.writeFile(shellPath(path.join(rootDir, name)), "Be kind.\n"),
      );
    try {
      beginSetupChangeTracking(turn);
      await write("notes.md");
      await expect(consumeSetupChanges(apps, turn)).resolves.toEqual([]);

      beginSetupChangeTracking(turn);
      await write(PROJECT_FILE_NAME);
      await expect(consumeSetupChanges(apps, turn)).resolves.toEqual([
        { change: "changed", kind: "instructions", name: "workspace" },
      ]);
    } finally {
      await fs.rm(path.join(rootDir, "notes.md"), { force: true });
      await fs.rm(path.join(rootDir, PROJECT_FILE_NAME), { force: true });
    }
  });
});

describe("a project's folder outside the workspace", () => {
  it("reads a CLAUDE.md written there as a change to the project", async () => {
    const elsewhere = mkdtempSync(path.join(os.tmpdir(), "setup-project-"));
    try {
      await createProject({ folder: elsewhere, name: "Site" });
      const agent = await agentFs({ folders: [elsewhere] });
      beginSetupChangeTracking(turn);

      await withTurnContext(turn, async () => {
        await agent.fs.writeFile(
          shellPath(path.join(elsewhere, "CLAUDE.md")),
          "Run the tests.\n",
        );
        await agent.fs.writeFile(
          shellPath(path.join(elsewhere, "README.md")),
          "A site.\n",
        );
      });

      await expect(consumeSetupChanges(apps, turn)).resolves.toMatchObject([
        { change: "changed", kind: "project", name: "Site" },
      ]);
    } finally {
      await fs.rm(elsewhere, { force: true, recursive: true });
    }
  });
});

function skill(name: string) {
  return `---\nname: ${name}\ndescription: ${name}\n---\n\nBody.\n`;
}

async function writeSkill(name: string) {
  await fs.mkdir(path.join(skillsDir, name), { recursive: true });
  await fs.writeFile(path.join(skillsDir, name, "SKILL.md"), skill(name));
}

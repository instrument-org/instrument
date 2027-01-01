import { createMemoryAppsConfig } from "../apps/memory-config";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type ChatId, ChatIdSchema } from "../../schemas/chat-id";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { createMockChatConfig } from "../../test/helpers/mock-chat-config";
import { ChatReads } from "../chat-reads";
import { ChatWrites } from "../chat-writes";
import { chatAskStates } from "../chat/asks";
import { markCardUndone, markSettingsUndone } from "../chat/card-undone";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { grantFolder } from "../chat/grants";
import { projectRecords, projectsStore } from "../chat/project-records";
import { createProject, listProjects, updateProject } from "../chat/projects";
import { beginTurnFileVersions, takeOriginals } from "../chat/turn-originals";
import { undoProjectChanges } from "../chat/undo-project-changes";
import { createLocalBashEnv } from "../create-bash-env";
import {
  beginSetupChangeTracking,
  consumeSetupChanges,
} from "../setup-changes";
import { instructionsToldByTurn } from "../setup-news";
import { instructionsDigest } from "../transcript/instructions-changes";
import { withTurnContext } from "../turn-context";
import { shellPath } from "../shell-path";
import { workspacePlaces } from "../workspace-places";
import { recordingWorkspace } from "../../test/helpers/recording-workspace";
import { usePlaces } from "../../test/helpers/use-places";
import { createMockServices, NO_APP } from "../../test/helpers/mock-services";

const apps = createMemoryAppsConfig();

// No session has a live agent here.
const workspace = recordingWorkspace({
  state: { sessionRefsByChatId: { get: () => [] } },
});

let counter = 0;
const roots: string[] = [];
let own: { chatId: ChatId; sessionId: StoreId.Session };

beforeEach(async () => {
  createMockChatConfig(
    ChatIdSchema.parse(`projects-command-${Date.now()}-${(counter += 1)}`),
  );
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "projects-command-"));
  roots.push(root);
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(path.join(root, "chats")),
    rootDir: WorkspaceDirSchema.parse(root),
    workspaceMachineDir: AbsolutePathSchema.parse(path.join(root, ".machine")),
  });
  const sessionId = StoreId.newSessionId();
  own = {
    chatId: await chatFor(sessionId, ChatIdSchema.parse("organizer")),
    sessionId,
  };
});

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { force: true, recursive: true });
  }
});

/** Runs commands in the chat's shell as one turn, and answers what the turn changed. */
async function turn(...commands: string[]) {
  const key = { id: own.chatId, sessionId: own.sessionId };
  beginSetupChangeTracking(key);
  const bash = await createLocalBashEnv({
    ...own,
    role: "chat",
    services: createMockServices({ ...NO_APP, workspace }),
  });
  const results = [];
  for (const command of commands) {
    results.push(await withTurnContext(key, () => bash.exec(command)));
  }
  return { changes: await consumeSetupChanges(apps, key), results };
}

async function project(name: string) {
  return (await listProjects()).find((each) => each.name === name);
}

describe("instrument projects set", () => {
  it("sets an icon in place of the emoji and a palette color, and records both", async () => {
    await createProject({ color: "#996d00", emoji: "🐭", name: "Remy" });
    const { changes, results } = await turn(
      "instrument projects set Remy --icon cooking-pot --color deep-violet",
    );
    expect(results[0]?.stdout).toMatchInlineSnapshot(`
      "Changed Remy: color deep-gold → deep-violet, emoji 🐭 → none, icon none → cooking-pot.
      "
    `);
    expect(await project("Remy")).toMatchObject({
      color: "#765fca",
      icon: "cooking-pot",
    });
    expect((await project("Remy"))?.emoji).toBeUndefined();
    expect(
      changes.map((change) => ({
        ...change,
        id: "<id>",
        ...(change.project && { project: { ...change.project, id: "<id>" } }),
      })),
    ).toMatchInlineSnapshot(`
      [
        {
          "change": "changed",
          "fields": [
            {
              "after": "#765fca",
              "before": "#996d00",
              "field": "color",
            },
            {
              "after": null,
              "before": "🐭",
              "field": "emoji",
            },
            {
              "after": "cooking-pot",
              "before": null,
              "field": "icon",
            },
          ],
          "id": "<id>",
          "kind": "project",
          "name": "Remy",
          "project": {
            "after": {
              "color": "#765fca",
              "icon": "cooking-pot",
              "name": "Remy",
            },
            "before": {
              "color": "#996d00",
              "emoji": "🐭",
              "name": "Remy",
            },
            "id": "<id>",
          },
        },
      ]
    `);
  });

  it("keeps the first value from before when a field is set twice in a turn", async () => {
    await createProject({ icon: "sun", name: "Daily" });
    const { changes } = await turn(
      "instrument projects set Daily --icon moon-stars",
      "instrument projects set Daily --icon coffee",
    );
    expect(changes[0]?.fields).toEqual([
      { after: "coffee", before: "sun", field: "icon" },
    ]);
  });

  it("follows a rename, recording it under the new name", async () => {
    const { id } = await createProject({ name: "Old Habit" });
    const { changes, results } = await turn(
      'instrument projects set "Old Habit" --name Habits --icon bank',
    );
    expect(
      results[0]?.stdout.replaceAll(
        shellPath(workspacePlaces().rootDir),
        "<workspace>",
      ),
    ).toMatchInlineSnapshot(`
      "Changed Habits: renamed from Old Habit, icon none → bank. Its folder moved to <workspace>/Projects/Habits/ with it.
      "
    `);
    expect(changes).toEqual([
      {
        change: "changed",
        fields: [
          { after: "Habits", before: "Old Habit", field: "name" },
          { after: "bank", before: null, field: "icon" },
        ],
        id,
        kind: "project",
        name: "Habits",
        project: {
          after: { icon: "bank", name: "Habits" },
          before: { name: "Old Habit" },
          id,
        },
      },
    ]);
  });

  it("records the look from before the turn's first change, under the old name", async () => {
    const { id } = await createProject({ name: "Plants" });
    const { changes } = await turn(
      "instrument projects set Plants --name Houseplants",
      "instrument projects set Houseplants --color deep-green",
      "instrument projects set Houseplants --icon plant",
    );
    expect(changes[0]?.project).toEqual({
      after: { color: "#218b30", icon: "plant", name: "Houseplants" },
      before: { name: "Plants" },
      id,
    });
  });

  it.each([
    ["an icon outside the set", "--icon cactus"],
    ["a color outside the palette", "--color '#ff00ff'"],
    ["an icon and an emoji at once", "--icon sun --emoji 🌞"],
  ])("refuses %s and writes nothing", async (_, flags) => {
    await createProject({ emoji: "🌵", name: "Hard Times" });
    const { changes, results } = await turn(
      `instrument projects set "Hard Times" ${flags}`,
    );
    expect(results[0]?.exitCode).not.toBe(0);
    expect(results[0]?.stderr).toMatchSnapshot();
    expect(await project("Hard Times")).toMatchObject({ emoji: "🌵" });
    expect(changes).toEqual([]);
  });
});

describe("instrument projects create", () => {
  it("makes the project's folder and its record, and records it as made", async () => {
    const { changes, results } = await turn(
      'instrument projects create Kitchen --icon cooking-pot --color deep-violet --about "Recipes and meal plans"',
    );
    const kitchen = await project("Kitchen");
    expect(results[0]?.stdout).toBe(
      `Created Kitchen, id ${kitchen?.id}. Its folder is ${shellPath(path.join(workspacePlaces().rootDir, "Projects", "Kitchen"))}/.\n`,
    );
    // A project with no instructions is an empty folder.
    expect(
      fs.readdirSync(path.join(workspacePlaces().rootDir, "Projects/Kitchen")),
    ).toEqual([]);
    const { created: _created, ...record } =
      projectRecords(await projectsStore()).get(kitchen?.id ?? "") ?? {};
    expect(record).toMatchInlineSnapshot(`
      {
        "about": "Recipes and meal plans",
        "color": "#765fca",
        "home": "Projects/Kitchen",
        "icon": "cooking-pot",
        "madeFolder": true,
        "name": "Kitchen",
      }
    `);
    expect(changes).toEqual([
      {
        change: "added",
        id: kitchen?.id,
        kind: "project",
        name: "Kitchen",
        project: {
          after: { color: "#765fca", icon: "cooking-pot", name: "Kitchen" },
          id: kitchen?.id,
        },
      },
    ]);
  });

  it("refuses a name a project in use has", async () => {
    await createProject({ emoji: "🍳", name: "Kitchen" });
    const { changes, results } = await turn(
      "instrument projects create kitchen --icon sun",
    );
    expect(results[0]?.exitCode).not.toBe(0);
    expect(results[0]?.stderr).toMatchInlineSnapshot(`
      "instrument projects: there already is a project called Kitchen. instrument projects set changes it.
      "
    `);
    expect(await project("Kitchen")).toMatchObject({ emoji: "🍳" });
    expect(changes).toEqual([]);
  });

  it("brings back a retired project by that name, recorded as brought back", async () => {
    const { id } = await createProject({ name: "Garden" });
    await updateProject(id, { retired: true });
    const { changes } = await turn("instrument projects create Garden");
    expect((await project("Garden"))?.retired).toBeUndefined();
    expect(changes[0]).toMatchObject({
      change: "changed",
      fields: [{ after: false, before: true, field: "retired" }],
      project: { id },
    });
  });
});

describe("a project on a folder of the user's", () => {
  let outside: string;

  beforeEach(() => {
    // A folder of the user's outside the workspace, which nothing but a
    // grant opens to a change.
    outside = fs.mkdtempSync(path.join(os.tmpdir(), "projects-outside-"));
    roots.push(outside);
    // The workspace is the folder the user picked, so it is the Instrument
    // folder every chat reaches.
    usePlaces({
      outputDir: AbsolutePathSchema.parse(workspacePlaces().rootDir),
    });
  });

  /** The permission cards up in the chat, as the card names each. */
  async function cards() {
    return (await chatAskStates(own.chatId)).map(({ ask, askers }) => ({
      reason: askers[0]?.reason,
      target: ask.kind === "permission" ? ask.target : undefined,
    }));
  }

  it("makes one at once on a folder in the Instrument folder, writing nothing into it", async () => {
    const folder = path.join(workspacePlaces().rootDir, "Clients", "Acme");
    fs.mkdirSync(folder, { recursive: true });

    const { results } = await turn(
      `instrument projects create Acme --folder ${shellPath(folder)}`,
    );

    expect(results[0]?.exitCode).toBe(0);
    const acme = await project("Acme");
    expect(acme?.folder).toBe(folder);
    expect(fs.readdirSync(folder)).toEqual([]);
    const { created: _created, ...record } =
      projectRecords(await projectsStore()).get(acme?.id ?? "") ?? {};
    expect(record).toEqual({ home: "Clients/Acme", name: "Acme" });
    expect(await cards()).toEqual([]);
  });

  it("puts up the permission card for a folder the chat does not reach, and makes it once allowed", async () => {
    const create = `instrument projects create Site --folder ${shellPath(outside)} <<'EOF'
Run the tests before every commit.
EOF`;
    const asked = await turn(create);

    expect(asked.results[0]?.exitCode).not.toBe(0);
    expect(asked.results[0]?.stderr.replaceAll(shellPath(outside), "<outside>"))
      .toMatchInlineSnapshot(`
      ""<outside>" is not a folder this chat reaches, so nothing was changed. The user now sees a card above the reply box asking for "<outside>"; your turn ends here, and once they allow it, run this command again.
      "
    `);
    expect(await project("Site")).toBeUndefined();
    expect(asked.changes).toEqual([]);
    expect(await cards()).toEqual([
      { reason: "To make this folder the project “Site”.", target: outside },
    ]);

    // The user's Allow on the card grants the folder in the chat.
    await grantFolder({ chatId: own.chatId, path: outside, source: "card" });
    const made = await turn(create);

    expect(made.results[0]?.exitCode).toBe(0);
    const site = await project("Site");
    expect(site).toMatchObject({
      folder: outside,
      instructions: "Run the tests before every commit.",
    });
    expect(fs.readdirSync(outside)).toEqual(["AGENTS.md"]);
    // Its hints also have a shown path where the temp folder is in the home folder.
    const record = projectRecords(await projectsStore()).get(site?.id ?? "");
    expect(record).toMatchObject({
      hints: { folderName: path.basename(outside) },
      name: "Site",
    });
    expect(record).not.toHaveProperty("home");
  });

  it.skipIf(process.platform === "win32")(
    "asks for the folder a link in the Instrument folder leads to",
    async () => {
      const link = path.join(workspacePlaces().rootDir, "Site");
      fs.symlinkSync(outside, link);

      const { results } =
        await turn(`instrument projects create Site --folder ${shellPath(link)} <<'EOF'
Run the tests before every commit.
EOF`);

      expect(results[0]?.exitCode).not.toBe(0);
      expect(await project("Site")).toBeUndefined();
      expect(fs.readdirSync(outside)).toEqual([]);
      expect(await cards()).toEqual([
        {
          reason: "To make this folder the project “Site”.",
          target: fs.realpathSync(outside),
        },
      ]);
    },
  );

  it.skipIf(process.platform === "win32")(
    "asks for the folder a link by the project's name in Projects leads to",
    async () => {
      const projects = path.join(workspacePlaces().rootDir, "Projects");
      fs.mkdirSync(projects);
      fs.symlinkSync(outside, path.join(projects, "Site"));
      const create = `instrument projects create Site <<'EOF'
Run the tests before every commit.
EOF`;

      const { results } = await turn(create);

      expect(results[0]?.exitCode).not.toBe(0);
      expect(await project("Site")).toBeUndefined();
      expect(fs.readdirSync(outside)).toEqual([]);
      expect(await cards()).toEqual([
        {
          reason: "To make this folder the project “Site”.",
          target: fs.realpathSync(outside),
        },
      ]);

      await grantFolder({
        chatId: own.chatId,
        path: fs.realpathSync(outside),
        source: "card",
      });
      expect((await turn(create)).results[0]?.exitCode).toBe(0);
      expect(fs.readdirSync(outside)).toEqual(["AGENTS.md"]);
    },
  );

  it("takes the folder already in Projects by its name at once", async () => {
    const folder = path.join(workspacePlaces().rootDir, "Projects", "Garden");
    fs.mkdirSync(folder, { recursive: true });
    const { results } = await turn("instrument projects create Garden");
    expect(results[0]?.exitCode).toBe(0);
    expect((await project("Garden"))?.folder).toBe(folder);
    expect(await cards()).toEqual([]);
  });

  it("refuses a folder that is not there, raising no card", async () => {
    const missing = path.join(outside, "nothing-here");
    const { results } = await turn(
      `instrument projects create Site --folder ${shellPath(missing)}`,
    );
    expect(results[0]?.exitCode).not.toBe(0);
    expect(results[0]?.stderr).toContain("there is no folder at");
    expect(await project("Site")).toBeUndefined();
    expect(await cards()).toEqual([]);
  });

  it("adds another folder once the user allows it, and takes one out leaving the folder be", async () => {
    await createProject({ name: "Kitchen" });
    const add = `instrument projects add-folder Kitchen ${shellPath(outside)}`;

    expect((await turn(add)).results[0]?.exitCode).not.toBe(0);
    expect(await cards()).toEqual([
      {
        reason: "To add this folder to the project “Kitchen”.",
        target: outside,
      },
    ]);
    expect((await project("Kitchen"))?.folders).toBeUndefined();

    await grantFolder({ chatId: own.chatId, path: outside, source: "card" });
    const added = await turn(add);
    expect(added.results[0]?.exitCode).toBe(0);
    expect(added.changes).toMatchObject([
      { folders: { added: [shellPath(outside)], removed: [] } },
    ]);
    // Its instructions were not written, so none are taken for the turn's.
    await expect(instructionsToldByTurn(added.changes)).resolves.toEqual({});
    expect((await project("Kitchen"))?.folders).toEqual([{ path: outside }]);

    const removed = await turn(
      `instrument projects remove-folder Kitchen ${shellPath(outside)}`,
    );
    expect(removed.results[0]?.exitCode).toBe(0);
    expect(removed.changes).toMatchObject([
      { folders: { added: [], removed: [shellPath(outside)] } },
    ]);
    expect((await project("Kitchen"))?.folders).toBeUndefined();
    expect(fs.existsSync(outside)).toBe(true);
  });

  it("will not take a project's own folder out of it", async () => {
    const kitchen = await createProject({ name: "Kitchen" });
    const { results } = await turn(
      `instrument projects remove-folder Kitchen ${shellPath(kitchen.folder ?? "")}`,
    );
    expect(results[0]?.exitCode).not.toBe(0);
    expect(results[0]?.stderr).toContain("own folder");
  });
});

describe("instrument projects instructions", () => {
  it("writes the instructions to the AGENTS.md in the project's folder, recorded as a change", async () => {
    const kitchen = await createProject({ name: "Kitchen" });
    const folder = kitchen.folder ?? "";

    const { changes, results } =
      await turn(`instrument projects instructions Kitchen <<'EOF'
Vegetarian only.
EOF`);

    expect(results[0]?.stdout.replaceAll(shellPath(folder), "<kitchen>"))
      .toMatchInlineSnapshot(`
      "Wrote Kitchen's instructions to <kitchen>/AGENTS.md.
      "
    `);
    expect(fs.readFileSync(path.join(folder, "AGENTS.md"), "utf8")).toBe(
      "Vegetarian only.\n",
    );
    expect((await project("Kitchen"))?.instructions).toBe("Vegetarian only.");
    // What the next message's card is compared with.
    await expect(instructionsToldByTurn(changes)).resolves.toEqual({
      projects: { [kitchen.id]: instructionsDigest("Vegetarian only.") },
    });
    expect(changes).toMatchObject([
      { change: "changed", kind: "project", name: "Kitchen" },
    ]);
  });

  it("writes them to the CLAUDE.md a folder has with no AGENTS.md", async () => {
    const kitchen = await createProject({ name: "Kitchen" });
    const folder = kitchen.folder ?? "";
    fs.writeFileSync(path.join(folder, "CLAUDE.md"), "Metric units.\n");

    const { results } =
      await turn(`instrument projects instructions Kitchen <<'EOF'
Vegetarian only.
EOF`);

    expect(results[0]?.stdout.replaceAll(shellPath(folder), "<kitchen>"))
      .toMatchInlineSnapshot(`
      "Wrote Kitchen's instructions to <kitchen>/CLAUDE.md.
      "
    `);
    expect(fs.existsSync(path.join(folder, "AGENTS.md"))).toBe(false);
    expect(fs.readFileSync(path.join(folder, "CLAUDE.md"), "utf8")).toBe(
      "Vegetarian only.\n",
    );
    expect((await project("Kitchen"))?.instructions).toBe("Vegetarian only.");
  });

  it.each([
    ["no text", "instrument projects instructions Kitchen"],
    ["an empty pipe", "printf '' | instrument projects instructions Kitchen"],
  ])("leaves the file as it was when given %s", async (_given, command) => {
    const kitchen = await createProject({ name: "Kitchen" });
    const file = path.join(kitchen.folder ?? "", "AGENTS.md");
    fs.writeFileSync(file, "Metric units.\n");

    const { results } = await turn(command);

    expect(results[0]?.exitCode).not.toBe(0);
    expect(results[0]?.stderr).toContain(shellPath(file));
    expect(fs.readFileSync(file, "utf8")).toBe("Metric units.\n");
  });

  it("keeps a copy of the instructions it replaces", async () => {
    const kitchen = await createProject({ name: "Kitchen" });
    const file = path.join(kitchen.folder ?? "", "AGENTS.md");
    fs.writeFileSync(file, "Metric units.\n");
    beginTurnFileVersions(own.sessionId, () =>
      Promise.resolve({ kept: [], made: false, taken: new Set() }),
    );

    await turn("instrument projects instructions Kitchen Vegetarian only.");

    const [original] = takeOriginals(own.sessionId).files;
    expect(original?.hostPath).toBe(file);
    expect(fs.readFileSync(original?.copy ?? "", "utf8")).toBe(
      "Metric units.\n",
    );
  });

  // The app writes the file as itself, outside every sandbox.
  it.skipIf(process.platform === "win32")(
    "writes nothing through an AGENTS.md linked out of the project's folder",
    async () => {
      const kitchen = await createProject({ name: "Kitchen" });
      const folder = kitchen.folder ?? "";
      const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), "elsewhere-"));
      const theirs = path.join(elsewhere, "notes.md");
      fs.writeFileSync(theirs, "theirs\n");
      fs.symlinkSync(theirs, path.join(folder, "AGENTS.md"));

      const { results } = await turn(
        "instrument projects instructions Kitchen Vegetarian only.",
      );

      expect(results[0]?.stderr).toContain("leads outside Kitchen's folder");
      expect(fs.readFileSync(theirs, "utf8")).toBe("theirs\n");
      fs.rmSync(elsewhere, { force: true, recursive: true });
    },
  );

  it("writes nothing for a project whose folder is not on this computer", async () => {
    const kitchen = await createProject({ name: "Kitchen" });
    fs.rmSync(kitchen.folder ?? "", { recursive: true });
    const { results } = await turn(
      "instrument projects instructions Kitchen Vegetarian only.",
    );
    expect(results[0]?.exitCode).not.toBe(0);
    expect(results[0]?.stderr).toContain("is not on this computer");
    expect(fs.existsSync(kitchen.folder ?? "")).toBe(false);
  });
});

describe("instrument projects retire and unretire", () => {
  it("takes a project out of the list and puts it back", async () => {
    await createProject({ name: "Day Planning" });
    const retired = await turn("instrument projects retire 'Day Planning'");
    expect(retired.changes[0]?.fields).toEqual([
      { after: true, before: false, field: "retired" },
    ]);
    expect((await turn("instrument projects list")).results[0]?.stdout).toBe(
      "There are no projects yet.\n",
    );
    await turn("instrument projects unretire 'Day Planning'");
    expect((await project("Day Planning"))?.retired).toBeUndefined();
  });
});

describe("instrument projects icons", () => {
  it("finds icons for the words given, best fit first", async () => {
    const { results } = await turn("instrument projects icons kitchen cooking");
    expect(results[0]?.stdout).toMatchInlineSnapshot(`
      "  cooking-pot  (Everyday)
      "
    `);
  });
});

describe("instrument projects list", () => {
  it("lists each project with its mark and its color by name", async () => {
    // Two made in one second, which is as finely as a project's start is kept.
    vi.useFakeTimers({ now: Date.UTC(2026, 10, 16), toFake: ["Date"] });
    await createProject({ color: "#82c7f0", icon: "bird", name: "X Growth" });
    await createProject({ emoji: "📚", name: "Reading" });
    vi.useRealTimers();
    const listed = (await turn("instrument projects list")).results[0]?.stdout;
    expect(
      listed
        ?.replaceAll(/prj_\w+/g, "<id>")
        .replaceAll(shellPath(workspacePlaces().rootDir), "<workspace>"),
    ).toMatchInlineSnapshot(`
      "  Reading  <id>  emoji 📚  folder <workspace>/Projects/Reading/
        X Growth  <id>  icon bird  color pale-blue  folder <workspace>/Projects/X Growth/
      "
    `);
  });

  it("says where each project's folder is, and which are not on this computer", async () => {
    const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), "projects-gone-"));
    roots.push(elsewhere);
    // Both made in one second, so they list by name.
    vi.useFakeTimers({ now: Date.UTC(2026, 10, 16), toFake: ["Date"] });
    const site = await createProject({ name: "Site" });
    await updateProject(site.id, { folders: [{ path: elsewhere }] });
    const gone = await createProject({ name: "Gone" });
    vi.useRealTimers();
    fs.rmSync(path.join(workspacePlaces().rootDir, "Projects", "Gone"), {
      recursive: true,
    });
    const listed = (await turn("instrument projects list")).results[0]?.stdout;
    expect(
      listed
        ?.replaceAll(site.id, "<site>")
        .replaceAll(gone.id, "<gone>")
        .replaceAll(shellPath(elsewhere), "<elsewhere>")
        .replaceAll(shellPath(workspacePlaces().rootDir), "<workspace>"),
    ).toMatchInlineSnapshot(`
      "  Gone  <gone>  folder <workspace>/Projects/Gone/ (not on this computer)
        Site  <site>  folder <workspace>/Projects/Site/  also <elsewhere>
      "
    `);
  });
});

describe("undoing a turn's project changes", () => {
  it("puts back the emoji, color and name, and leaves what the person changed since", async () => {
    await createProject({ color: "#996d00", emoji: "🐭", name: "Remy" });
    await createProject({ color: "#d4bc79", emoji: "📚", name: "Reading" });
    const { changes } = await turn(
      "instrument projects set Remy --icon cooking-pot --color deep-violet --name Kitchen",
      "instrument projects set Reading --color pale-violet",
    );
    // The person picks another color for Reading before undoing.
    const reading = await project("Reading");
    await updateProject(reading?.id ?? "", { color: "#82c7f0" });
    const recorded = changes.flatMap((change) =>
      change.fields ? [{ fields: change.fields, name: change.name }] : [],
    );
    expect(await undoProjectChanges(recorded)).toEqual({
      skipped: 1,
      undone: 4,
      undoneNames: ["Remy"],
    });
    expect(await project("Remy")).toMatchObject({
      color: "#996d00",
      emoji: "🐭",
    });
    expect((await project("Remy"))?.icon).toBeUndefined();
    expect(await project("Reading")).toMatchObject({ color: "#82c7f0" });
  });

  it("brings a deleted project back", async () => {
    await createProject({ name: "Events" });
    const { changes } = await turn("instrument projects retire Events");
    await undoProjectChanges(
      changes.flatMap((change) =>
        change.fields ? [{ fields: change.fields, name: change.name }] : [],
      ),
    );
    expect((await project("Events"))?.retired).toBeUndefined();
  });

  it("deletes a project the turn made, keeping its folder", async () => {
    const { changes } = await turn("instrument projects create Pantry");
    expect(
      await undoProjectChanges(
        changes.map(({ fields, name, project: looks }) => ({
          fields: fields ?? [],
          name,
          ...(looks && { project: looks }),
        })),
      ),
    ).toEqual({ skipped: 0, undone: 1, undoneNames: ["Pantry"] });
    expect((await project("Pantry"))?.retired).toBe(true);
  });

  it("finds a project by its id when the person renamed it since", async () => {
    await createProject({ color: "#996d00", name: "Daily" });
    const { changes } = await turn(
      "instrument projects set Daily --color deep-violet",
    );
    const daily = await project("Daily");
    await updateProject(daily?.id ?? "", { name: "Mornings" });
    expect(
      await undoProjectChanges(
        changes.flatMap(({ fields, name, project: looks }) =>
          fields ? [{ fields, name, ...(looks && { project: looks }) }] : [],
        ),
      ),
    ).toMatchObject({ skipped: 0, undone: 1 });
    expect(await project("Mornings")).toMatchObject({ color: "#996d00" });
  });
});

describe("marking a changes card undone", () => {
  /** A reply's card with `part` on it, and the mark it has now. */
  async function cardWith(
    part:
      | {
          data: SessionMessageDataPart.SettingChangesDataPart;
          type: "data-settingChanges";
        }
      | {
          data: SessionMessageDataPart.SetupChangesDataPart;
          type: "data-setupChanges";
        },
  ) {
    const messageId = StoreId.newMessageId();
    const partId = StoreId.newPartId();
    const ids = { messageId, sessionId: own.sessionId };
    (
      await ChatWrites.saveMessageWithParts(
        {
          id: messageId,
          metadata: {
            createdAt: new Date(),
            finishReason: "stop",
            modelId: "glm-5.3-flash",
            providerId: "openai-compatible",
            sessionId: own.sessionId,
          },
          parts: [
            {
              ...part,
              metadata: { ...ids, createdAt: new Date(), id: partId },
            },
          ],
          role: "assistant",
        },
        own.chatId,
      )
    )._unsafeUnwrap();
    const undoneOf = async () => {
      const transcript = (
        await ChatReads.transcript({
          chatId: own.chatId,
          sessionId: own.sessionId,
        })
      )._unsafeUnwrap();
      const saved = transcript
        .flatMap((message) => message.parts)
        .find((each) => each.metadata.id === partId);
      return saved?.type === part.type ? saved.data.undone : "missing";
    };
    return { card: { ...ids, chatId: own.chatId, partId }, undoneOf };
  }

  it("writes onto the card that its Undo put something back, once", async () => {
    await createProject({ name: "Plants" });
    const { changes } = await turn(
      "instrument projects set Plants --name Houseplants",
    );
    const { card, undoneOf } = await cardWith({
      data: { changes },
      type: "data-setupChanges",
    });
    await markCardUndone(card, { skipped: 0, undone: 0 });
    expect(await undoneOf()).toBeUndefined();
    await markCardUndone(card, { skipped: 1, undone: 2 });
    const first = await undoneOf();
    expect(first).toMatchObject({ skipped: 1 });
    await markCardUndone(card, { skipped: 0, undone: 1 });
    expect(await undoneOf()).toEqual(first);
  });

  it("writes over a settings card's mark once what it left goes back", async () => {
    const change = (id: string) => ({
      after: { label: "On", value: "true" },
      before: { label: "Off", value: "false" },
      id,
      title: id,
    });
    const { card, undoneOf } = await cardWith({
      data: { changes: [change("dark"), change("dock"), change("displays")] },
      type: "data-settingChanges",
    });
    await markSettingsUndone(card, {
      left: ["displays"],
      skipped: 2,
      undone: 1,
    });
    expect(await undoneOf()).toMatchObject({ left: ["displays"], skipped: 2 });
    await markSettingsUndone(card, { left: [], skipped: 0, undone: 1 });
    const last = await undoneOf();
    expect(last).toEqual({ at: expect.any(String), skipped: 1 });
    await markSettingsUndone(card, { left: [], skipped: 0, undone: 1 });
    expect(await undoneOf()).toEqual(last);
  });
});
